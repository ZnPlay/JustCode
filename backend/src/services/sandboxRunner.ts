import { promises as fs } from 'fs';
import { spawn } from 'child_process';
import * as path from 'path';
import { randomUUID } from 'crypto';
import {
    DOCKER_SANDBOX_CPUS,
    DOCKER_SANDBOX_MEMORY,
    DOCKER_SANDBOX_PIDS_LIMIT,
    MAX_OUTPUT_LENGTH,
    SANDBOX_MODE,
} from '../constants';

// The configured mode determines whether a command can run on the host.
type SandboxMode = 'auto' | 'docker' | 'local';

// Pass command arguments directly to the runtime or Docker without using a shell.
export interface SandboxCommandOptions {
    command: string;
    args: string[];
    cwd: string;
    timeoutMs: number;
    stdin?: string;
    image: string;
    writableWorkspace?: boolean;
}

// Keep failures in the execution environment separate from errors in the solution.
export interface SandboxCommandResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    timedOut: boolean;
    outputExceeded: boolean;
    sandboxMode: 'docker' | 'local';
    infrastructureError?: string;
}

// Docker checks and local runs use the same code to handle time limits and input.
interface ProcessRunOptions {
    command: string;
    args: string[];
    cwd?: string;
    timeoutMs: number;
    stdin?: string;
    env?: NodeJS.ProcessEnv;
    detached?: boolean;
}

// Record the reason a process stopped because an exit code alone cannot identify a timeout.
interface ProcessRunResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    timedOut: boolean;
    outputExceeded: boolean;
}

// Remember whether each Docker image was ready the first time this backend checked it.
// Restart the backend to check again after changing Docker or installing an image.
const dockerAvailability = new Map<string, Promise<boolean>>();

// Track containers that might still be running after a failed cleanup.
// The next request must finish this cleanup before starting another run.
const pendingContainers = new Map<string, string>();
const deferredWorkspaces = new Set<string>();
// Mark the directory for deletion after Docker confirms that the container is gone.
export function deferWorkspaceCleanup(workspaceDir: string): void { deferredWorkspaces.add(workspaceDir); }
// Check whether any container might still be using files in this directory.
export function hasPendingContainer(workspaceDir: string): boolean {
    return [...pendingContainers.values()].includes(workspaceDir);
}


// Run judge commands in Docker or directly on the host.
// Time and output limits alone cannot isolate local code from the host.
export class SandboxRunner {
    // Auto mode can choose local execution if Docker is unavailable, but Docker mode never does.
    async execute(options: SandboxCommandOptions): Promise<SandboxCommandResult> {
        const pendingError = await this.reconcileContainers();
        if (pendingError) return { stdout: '', stderr: pendingError, exitCode: 1, timedOut: false,
            outputExceeded: false, sandboxMode: 'docker', infrastructureError: pendingError };
        const mode = this.normalizeMode(SANDBOX_MODE);
        if (mode === 'docker' || (mode === 'auto' && await this.isDockerImageReady(options.image))) {
            return this.executeDocker(options);
        }

        return this.executeLocal(options);
    }

    // Reject misspelled modes to avoid running code locally by mistake.
    private normalizeMode(mode: string): SandboxMode {
        if (mode === 'docker' || mode === 'local' || mode === 'auto') {
            return mode;
        }
        throw new Error(`Invalid JUSTCODE_SANDBOX_MODE: ${mode}`);
    }

    // Share the same check when several requests need an image at once.
    private async isDockerImageReady(image: string): Promise<boolean> {
        if (!dockerAvailability.has(image)) {
            dockerAvailability.set(image, this.checkDockerImage(image));
        }
        return dockerAvailability.get(image)!;
    }

    // Auto mode checks whether the current Docker daemon responds and has the requested image.
    private async checkDockerImage(image: string): Promise<boolean> {
        const dockerVersion = await this.runProcess({
            command: 'docker',
            args: ['version', '--format', '{{.Server.Version}}'],
            timeoutMs: 3000,
        });
        if (dockerVersion.exitCode !== 0) {
            return false;
        }

        const imageInspect = await this.runProcess({
            command: 'docker',
            args: ['image', 'inspect', image],
            timeoutMs: 3000,
        });
        return imageInspect.exitCode === 0;
    }

    // Local code runs with the host user's file and network permissions.
    private async executeLocal(options: SandboxCommandOptions): Promise<SandboxCommandResult> {
        // Pass arguments directly to the program without starting a shell.
        const result = await this.runProcess({
            command: options.command,
            args: options.args,
            cwd: options.cwd,
            timeoutMs: options.timeoutMs,
            stdin: options.stdin,
            detached: process.platform !== 'win32',
            env: this.createLocalEnv(options.cwd),
        });

        return {
            ...result,
            sandboxMode: 'local',
        };
    }

    // Give each command a unique container name so cleanup targets only that run.
    private async executeDocker(options: SandboxCommandOptions): Promise<SandboxCommandResult> {
        const containerName = `justcode-${randomUUID()}`;
        const workspaceMode = options.writableWorkspace ? 'rw' : 'ro';
        // Disable network access, drop extra privileges and limit CPU, memory and process count.
        // Make the container's root filesystem read-only and provide writable temporary storage in /tmp.
        // Share only the workspace directory from the host and allow writes when compiling Java.
        const dockerArgs = [
            'run',
            '--rm',
            '--interactive',
            '--pull=never',
            '--name',
            containerName,
            '--network',
            'none',
            '--cpus',
            DOCKER_SANDBOX_CPUS,
            '--memory',
            DOCKER_SANDBOX_MEMORY,
            '--memory-swap',
            DOCKER_SANDBOX_MEMORY,
            '--pids-limit',
            DOCKER_SANDBOX_PIDS_LIMIT,
            '--read-only',
            '--cap-drop',
            'ALL',
            '--security-opt',
            'no-new-privileges',
            '--tmpfs',
            '/tmp:rw,noexec,nosuid,size=64m',
            '-e',
            'HOME=/tmp',
            '-e',
            'TMPDIR=/tmp',
            '-e',
            'PYTHONDONTWRITEBYTECODE=1',
            '-e',
            'JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/tmp',
            ...this.getDockerUserArgs(),
            '-v',
            `${path.resolve(options.cwd)}:/workspace:${workspaceMode}`,
            '-w',
            '/workspace',
            options.image,
            options.command,
            ...options.args,
        ];

        const result = await this.runProcess({
            command: 'docker',
            args: dockerArgs,
            timeoutMs: options.timeoutMs,
            stdin: options.stdin,
        });

        // Stopping the Docker client can leave the container running.
        // Keep its workspace until Docker confirms removal.
        if (result.exitCode !== 0 || result.timedOut || result.outputExceeded) {
            const cleanupError = await this.removeContainer(containerName);
            if (cleanupError) {
                pendingContainers.set(containerName, options.cwd);
                console.error(cleanupError);
                return { ...result, exitCode: 1, stderr: [result.stderr, cleanupError].filter(Boolean).join('\n'),
                    sandboxMode: 'docker', infrastructureError: cleanupError };
            }
        }

        return {
            ...result,
            sandboxMode: 'docker',
        };
    }

    // Retry removal once and treat an already missing container as a successful cleanup.
    private async removeContainer(containerName: string): Promise<string | undefined> {
        let detail = '';
        for (let attempt = 0; attempt < 2; attempt++) {
            const removal = await this.runProcess({ command: 'docker', args: ['rm', '--force', containerName], timeoutMs: 3000 });
            if (!removal.timedOut && !removal.outputExceeded && (removal.exitCode === 0 ||
                /No such container(?::|\s)/i.test(removal.stderr))) return undefined;
            detail = removal.timedOut ? 'cleanup timed out' : removal.stderr.slice(0, 1024) || `exit ${removal.exitCode}`;
        }
        return `Docker cleanup could not be confirmed for ${containerName}: ${detail}. Further execution is blocked until cleanup succeeds.`;
    }

    // Retry pending removals and delete each saved directory after its last container is gone.
    private async reconcileContainers(): Promise<string | undefined> {
        for (const [containerName, workspace] of pendingContainers) {
            const error = await this.removeContainer(containerName);
            if (error) return error;
            pendingContainers.delete(containerName);
            if (!hasPendingContainer(workspace) && deferredWorkspaces.delete(workspace)) {
                await fs.rm(workspace, { recursive: true, force: true }).catch(error => console.error('Failed to remove recovered workspace:', error));
            }
        }
        return undefined;
    }

    // Point temporary files at the workspace and leave host credentials out of the environment.
    private createLocalEnv(workspaceDir: string): NodeJS.ProcessEnv {
        return {
            PATH: process.env.PATH || '',
            ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
            HOME: workspaceDir,
            TMPDIR: workspaceDir,
            TEMP: workspaceDir,
            TMP: workspaceDir,
            LANG: 'C.UTF-8',
            LC_ALL: 'C.UTF-8',
            PYTHONDONTWRITEBYTECODE: '1',
            JAVA_TOOL_OPTIONS: '-Djava.io.tmpdir=.',
        };
    }

    // Use the host user's numeric IDs when available so compiler output belongs to that user.
    private getDockerUserArgs(): string[] {
        if (process.platform === 'win32') {
            return [];
        }

        const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
        const gid = typeof process.getgid === 'function' ? process.getgid() : undefined;
        if (typeof uid !== 'number' || typeof gid !== 'number') {
            return [];
        }

        return ['--user', `${uid}:${gid}`];
    }

    // Stop a command if it runs too long or produces too much output.
    private runProcess(options: ProcessRunOptions): Promise<ProcessRunResult> {
        return new Promise((resolve) => {
            const child = spawn(options.command, options.args, {
                cwd: options.cwd,
                env: options.env,
                detached: options.detached,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            const stdoutChunks: Buffer[] = [];
            const stderrChunks: Buffer[] = [];
            let outputBytes = 0;
            let settled = false;
            let timedOut = false;
            let outputExceeded = false;
            let processError = '';

            // The process may have already exited by the time we send the signal.
            const killChild = () => {
                try {
                    // On Unix, a negative ID targets the whole process group, including surviving children.
                    if (options.detached && child.pid && process.platform !== 'win32') {
                        process.kill(-child.pid, 'SIGKILL');
                    } else {
                        child.kill('SIGKILL');
                    }
                } catch {
                }
            };
            // Close the pipes after stopping the process so a child holding them open cannot delay cleanup.
            const stop = () => {
                killChild();
                child.stdin.destroy();
                child.stdout.destroy();
                child.stderr.destroy();
            };
            // Handle the first completion event only because a process error can also trigger a close event.
            const finish = (exitCode: number) => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                // Decode once so multi-byte UTF-8 characters split across chunks stay intact.
                resolve({
                    stdout: Buffer.concat(stdoutChunks).toString('utf8'),
                    stderr: processError || (outputExceeded ? 'Output limit exceeded' : '') ||
                        Buffer.concat(stderrChunks).toString('utf8'),
                    exitCode,
                    timedOut,
                    outputExceeded,
                });
            };
            // Count both streams toward one byte limit and keep only the part of each chunk that fits.
            const appendOutput = (chunks: Buffer[], chunk: Buffer) => {
                if (settled || outputExceeded || timedOut) return;
                const remaining = MAX_OUTPUT_LENGTH - outputBytes;
                const kept = chunk.subarray(0, remaining);
                chunks.push(kept);
                outputBytes += kept.length;
                if (chunk.length > remaining) {
                    outputExceeded = true;
                    stop();
                }
            };
            const timeout = setTimeout(() => {
                timedOut = true;
                stop();
            }, options.timeoutMs);

            child.stdout.on('data', (chunk: Buffer) => appendOutput(stdoutChunks, chunk));
            child.stderr.on('data', (chunk: Buffer) => appendOutput(stderrChunks, chunk));
            // A solution may exit before reading all its input.
            // Ignore a closed input pipe so an early exit cannot crash the API.
            child.stdin.on('error', (error: NodeJS.ErrnoException) => {
                if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') {
                    processError = error.message;
                    stop();
                }
            });
            child.on('error', (error) => {
                processError = error.message;
                finish(1);
            });
            child.on('exit', () => {
                if (options.detached) killChild();
            });
            child.on('close', (code) => {
                finish(timedOut ? -1 : outputExceeded || processError ? 1 : code ?? 1);
            });
            child.stdin.end(options.stdin);
        });
    }
}
