import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupWorkspace } from '../backend/src/services/executionUtils';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SandboxCommandOptions, SandboxCommandResult, SandboxRunner, hasPendingContainer } from '../backend/src/services/sandboxRunner';
import { MAX_OUTPUT_LENGTH } from '../backend/src/constants';

// Expose the local execution method to these tests without changing the runner's public API.
type LocalRunner = {
    executeLocal(options: SandboxCommandOptions): Promise<SandboxCommandResult>;
};
// Run a local Node process so installing Docker cannot change the test results.
function execute(code: string, overrides: Partial<SandboxCommandOptions> = {}) {
    return (new SandboxRunner() as unknown as LocalRunner).executeLocal({
        command: process.execPath, args: ['-e', code], cwd: process.cwd(), timeoutMs: 1500, image: 'unused', ...overrides,
    });
}

test('sandbox preserves multi-byte UTF-8 split over stdout chunks', async () => {
    // Write the first byte of the emoji separately to test how the reader joins incomplete characters.
    const result = await execute('process.stdout.write(Buffer.from([0xf0])); setTimeout(() => process.stdout.write(Buffer.from([0x9f,0x98,0x80])), 20)');
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, '😀');
});

test('sandbox bounds combined output in bytes and stops noisy processes', async () => {
    // Keep the process alive so only the output limit or timeout can stop it.
    const result = await execute(`process.stdout.write(Buffer.alloc(${MAX_OUTPUT_LENGTH + 1024}, 97)); setInterval(() => {}, 1000)`);
    assert.equal(result.outputExceeded, true);
    assert.equal(result.timedOut, false);
    assert.ok(Buffer.byteLength(result.stdout) <= MAX_OUTPUT_LENGTH);
    assert.equal(result.exitCode, 1);
});

test('closing stdin early does not raise an unhandled EPIPE', async () => {
    // Send more input than the pipe can hold so the child exits while the parent is still writing.
    const result = await execute('process.exit(0)', { stdin: 'x'.repeat(2 * 1024 * 1024) });
    assert.equal(result.exitCode, 0);
});

test('signal termination is a failure and timeout is explicit', { skip: process.platform === 'win32' }, async () => {
    // Only a timeout should set timedOut, even though both processes stop early.
    const signal = await execute('process.kill(process.pid, "SIGTERM")');
    assert.notEqual(signal.exitCode, 0);
    assert.equal(signal.timedOut, false);
    const timeout = await execute('setInterval(() => {}, 1000)', { timeoutMs: 50 });
    assert.equal(timeout.timedOut, true);
    assert.equal(timeout.exitCode, -1);
});

test('sandbox terminates descendants after the parent exits successfully', { skip: process.platform === 'win32' }, async () => {
    const result = await execute('const {spawn}=require("node:child_process"); const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); console.log(child.pid); child.unref()');
    assert.equal(result.exitCode, 0);
    const pid = Number(result.stdout.trim());
    assert.ok(pid > 0);
    // Signal zero checks whether the child still exists without stopping it.
    for (let attempt = 0; attempt < 50; attempt++) {
        try { process.kill(pid, 0); } catch (error) {
            assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    // Stop the child ourselves if the sandbox left it running.
    try { process.kill(pid, 'SIGKILL'); } catch {}
    assert.fail('Descendant is still running after the parent exited');
});

test('Docker forwards stdin and awaits forced removal after output overflow', async () => {
    // Replace the Docker command with a test double that records the input and cleanup calls.
    type DockerRunner = {
        executeDocker(options: SandboxCommandOptions): Promise<SandboxCommandResult>;
        runProcess(options: { command: string; args: string[]; stdin?: string }): Promise<Omit<SandboxCommandResult, 'sandboxMode'>>;
    };
    const runner = new SandboxRunner() as unknown as DockerRunner;
    const calls: { command: string; args: string[]; stdin?: string }[] = [];
    let removed = false;
    // Delay the simulated removal so the test catches a runner that returns too soon.
    runner.runProcess = async options => {
        calls.push(options);
        if (options.args[0] === 'rm') {
            await new Promise(resolve => setTimeout(resolve, 5));
            removed = true;
            return { stdout: '', stderr: '', exitCode: 0, timedOut: false, outputExceeded: false };
        }
        return { stdout: '', stderr: '', exitCode: 1, timedOut: false, outputExceeded: true };
    };
    await runner.executeDocker({ command: 'python3', args: ['runner.py'], cwd: process.cwd(), timeoutMs: 1000, stdin: '{"a":1}', image: 'test-image' });
    assert.ok(calls[0].args.includes('--interactive'));
    assert.equal(calls[0].stdin, '{"a":1}');
    assert.deepEqual(calls[1].args.slice(0, 2), ['rm', '--force']);
    assert.equal(removed, true);
});


test('Docker cleanup handles not-found, daemon failures, timeout, and recovery', async () => {
    // Simulate Docker errors while keeping the real cleanup and retry logic.
    type DockerRunner = {
        executeDocker(options: SandboxCommandOptions): Promise<SandboxCommandResult>;
        execute(options: SandboxCommandOptions): Promise<SandboxCommandResult>;
        runProcess(options: { command: string; args: string[] }): Promise<Omit<SandboxCommandResult, 'sandboxMode'>>;
    };
    const options = { command: 'python3', args: ['runner.py'], cwd: process.cwd(), timeoutMs: 1000, image: 'test-image' };
    // If Docker says the container is already gone, cleanup can finish without a retry.
    for (const kind of ['not-found', 'unavailable', 'timeout']) {
        const runner = new SandboxRunner() as unknown as DockerRunner;
        const calls: string[][] = [];
        let recovered = false;
        runner.runProcess = async command => {
            calls.push(command.args);
            if (command.args[0] === 'run') return { stdout: '', stderr: '', exitCode: -1, timedOut: true, outputExceeded: false };
            if (command.args[0] === 'rm' && !recovered) return { stdout: '', stderr: kind === 'not-found' ? 'Error response from daemon: No such container: test' : 'simulated daemon failure', exitCode: 1, timedOut: kind === 'timeout', outputExceeded: false };
            return { stdout: '', stderr: '', exitCode: 0, timedOut: false, outputExceeded: false };
        };
        try {
            const result = await runner.executeDocker(options);
            if (kind === 'not-found') {
                assert.equal(result.infrastructureError, undefined);
                assert.equal(calls.length, 2);
            } else {
                assert.match(result.infrastructureError || '', /justcode-[a-f0-9-]+/);
                assert.match(result.infrastructureError || '', kind === 'timeout' ? /cleanup timed out/ : /simulated daemon failure/);
                assert.equal(calls.filter(args => args[0] === 'rm').length, 2);
                assert.equal(hasPendingContainer(options.cwd), true);
                // Until removal succeeds, a new request may only retry cleanup.
                calls.length = 0;
                const blocked = await runner.execute(options);
                assert.ok(blocked.infrastructureError);
                assert.equal(calls.every(args => args[0] === 'rm'), true);
            }
        } finally {
            recovered = true;
            await runner.execute(options);
            assert.equal(hasPendingContainer(options.cwd), false);
        }
    }
});


test('a workspace is retained until its pending Docker container is removed', async () => {
    const workspace = await fs.mkdtemp(join(tmpdir(), 'justcode-pending-'));
    // Let the test decide when Docker becomes available again without starting a container.
    type DockerRunner = {
        executeDocker(options: SandboxCommandOptions): Promise<SandboxCommandResult>;
        execute(options: SandboxCommandOptions): Promise<SandboxCommandResult>;
        runProcess(options: { args: string[] }): Promise<Omit<SandboxCommandResult, 'sandboxMode'>>;
    };
    const runner = new SandboxRunner() as unknown as DockerRunner;
    let recovered = false;
    runner.runProcess = async () => ({ stdout: '', stderr: recovered ? '' : 'daemon unavailable', exitCode: recovered ? 0 : 1, timedOut: false, outputExceeded: false });
    const options = { command: 'python3', args: ['runner.py'], cwd: workspace, timeoutMs: 1000, image: 'test' };
    try {
        // The container may still be using these files while Docker is unavailable.
        await runner.executeDocker(options);
        await cleanupWorkspace(workspace);
        assert.equal((await fs.stat(workspace)).isDirectory(), true);
        recovered = true;
        await runner.execute(options);
        await assert.rejects(fs.stat(workspace), { code: 'ENOENT' });
    } finally {
        recovered = true;
        await runner.execute(options);
        await fs.rm(workspace, { recursive: true, force: true });
    }
});
