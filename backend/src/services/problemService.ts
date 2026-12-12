import { parseJson } from '../shared/json';
import { promises as fs } from 'fs';
import * as path from 'path';
import { isProblemId, isRecord, validateMetadata, validateTestcases } from './problemValidation';
import { hasErrorCode, invalidInput, mapInBatches, MAX_DATA_BYTES, type ReadGroup, readTextFile, withStorageLock, writeJsonAtomic } from './storage';
import { RequestError } from '../requestValidation';
import { PracticeDatabase, IdentifiedSubmit } from './practiceDatabase';
import { PROJECT_ROOT } from './practiceSchema';
import { PROTECTED_PROBLEMS } from '../constants';
import {
    HiddenTestcaseImportRequest,
    HiddenTestcaseImportResponse,
    Problem,
    ProblemMetadata,
    ProblemProgress,
    Testcase,
} from '../types';

// Keep problem files on disk and store personal drafts and submissions in SQLite.
export class ProblemService {
    private readonly projectRoot: string;
    private readonly problemsDir: string;

    // Resolve the project root once so later changes to the working directory cannot move the catalog.
    constructor(projectRoot: string, readonly practice: PracticeDatabase) {
        this.projectRoot = path.resolve(projectRoot);
        this.problemsDir = path.join(this.projectRoot, 'problems');
    }

    // Mark unfinished submissions as interrupted without running them again.
    // Resume pending deletions before opening the catalog.
    static async open(root = PROJECT_ROOT): Promise<ProblemService> {
        const practice = await PracticeDatabase.open(root);
        const service = new ProblemService(root, practice);
        try {
            practice.interruptUnfinished();
            for (const { problemId, token } of practice.pendingDeletes()) await service.finishDeletion(problemId, token);
            return service;
        } catch (error) {
            practice.close();
            throw error;
        }
    }

    // Restrict IDs to safe file names and use lowercase so two IDs cannot refer to the same directory.
    private validateProblemId(problemId: string): void {
        if (!isProblemId(problemId)) {
            throw invalidInput('Invalid problem ID');
        }
    }

    // Check both the ID and the deletion record before building a problem path.
    private getProblemDir(problemId: string): string {
        this.validateProblemId(problemId);
        this.assertAvailable(problemId);
        return path.join(this.problemsDir, problemId);
    }

    // Block access until cleanup has removed both the old files and the matching practice data.
    private assertAvailable(problemId: string): void {
        if (this.practice.deletionToken(problemId)) throw new RequestError('Problem deletion is pending', 409);
    }

    // Require real directories at both levels so a link cannot redirect access to another folder.
    private async assertProblemDirectory(problemDir: string): Promise<void> {
        for (const directory of new Set([this.problemsDir, problemDir])) {
            const stat = await fs.lstat(directory);
            if (!stat.isDirectory() || stat.isSymbolicLink()) {
                throw invalidInput('Problem storage must use directories, not symbolic links');
            }
        }
    }

    // Parse the file here and let each caller check the fields it needs.
    private async readJsonFile(filePath: string, group?: ReadGroup): Promise<unknown> {
        await this.assertProblemDirectory(path.dirname(filePath));
        const content = await readTextFile(filePath, group);
        return parseJson(content);
    }

    // Use the same validated metadata file for listing, display, and execution.
    private async readProblemMetadata(problemDir: string, group?: ReadGroup): Promise<ProblemMetadata> {
        return validateMetadata(await this.readJsonFile(path.join(problemDir, 'problem.json'), group), path.basename(problemDir));
    }

    // Read and parse the visible tests as JSON.
    // The caller validates the cases once it has the problem metadata.
    private readVisibleTestcases(problemDir: string, group?: ReadGroup): Promise<unknown> {
        return this.readJsonFile(path.join(problemDir, 'testcases_visible.json'), group);
    }

    // New imports can run before the user adds hidden tests.
    private async readHiddenTestcases(problemDir: string, group?: ReadGroup): Promise<unknown> {
        try {
            return await this.readJsonFile(path.join(problemDir, 'testcases_hidden.json'), group);
        } catch (error) {
            // Only a missing file counts as an empty set because ignoring damaged tests could change the verdict.
            if (hasErrorCode(error, 'ENOENT')) return [];
            throw error;
        }
    }

    // Accept a path relative to the project root for imports that are too large to paste.
    private async readProjectRelativeFile(projectPath: string): Promise<string> {
        if (typeof projectPath !== 'string') throw invalidInput('Project path is required');
        const rawPath = projectPath.trim();
        if (!rawPath) {
            throw invalidInput('Project path is required');
        }
        if (path.isAbsolute(rawPath)) {
            throw invalidInput('Project path must be relative to the JustCode project');
        }

        const resolvedPath = path.resolve(this.projectRoot, rawPath);
        const projectRootRealPath = await fs.realpath(this.projectRoot);
        let fileRealPath: string;
        try {
            // Resolve symlinks before checking that the file stays inside the project.
            fileRealPath = await fs.realpath(resolvedPath);
        } catch {
            throw invalidInput('Project path must point to an existing file');
        }
        if (fileRealPath !== projectRootRealPath && !fileRealPath.startsWith(projectRootRealPath + path.sep)) {
            throw invalidInput('Project path must stay inside the JustCode project');
        }

        try {
            return await readTextFile(fileRealPath, 'background');
        } catch (error) {
            throw invalidInput(error instanceof Error ? error.message : 'Cannot read project file');
        }
    }

    // Check the size, structure and parameter names of the incoming test cases.
    // A null output skips the return type check, even when the problem expects an integer.
    // The importer checks the format but cannot verify that the supplied answers are correct.
    private parseHiddenTestcases(content: string, metadata: ProblemMetadata): Testcase[] {
        if (Buffer.byteLength(content, 'utf-8') > MAX_DATA_BYTES) {
            throw invalidInput('Hidden testcase content cannot exceed 64 MB');
        }
        try {
            return validateTestcases(parseJson(content), metadata, false);
        } catch (error) {
            throw invalidInput(error instanceof SyntaxError ? 'Hidden testcase content must be valid JSON'
                : error instanceof Error ? error.message : 'Invalid hidden testcases');
        }
    }

    // List problems with valid metadata and at least one visible test.
    async getAllProblems(): Promise<ProblemMetadata[]> {
        await this.assertProblemDirectory(this.problemsDir);
        const entries = await fs.readdir(this.problemsDir, { withFileTypes: true });
        const problems = (await mapInBatches(
            entries.filter((entry) => entry.isDirectory() && isProblemId(entry.name)),
            async (entry): Promise<ProblemMetadata | null> => {
                try {
                    const problemDir = this.getProblemDir(entry.name);
                    const metadata = await this.readProblemMetadata(problemDir, 'background');
                    // Apply the checks shared by both languages when listing visible tests.
                    // Java checks declared integer parameters before compilation.
                    // Without params, the default sortArray runner checks each integer at runtime.
                    validateTestcases(await this.readVisibleTestcases(problemDir, 'background'), metadata, false);
                    return metadata;
                } catch {
                    // Skip this entry so a damaged problem cannot prevent the rest of the catalog from loading.
                    console.warn(`Skipping invalid problem directory: ${entry.name}`);
                    return null;
                }
            }))
            .filter((problem): problem is ProblemMetadata => problem !== null);

        // Sort by the complete title shown in the list, including any number at the start.
        problems.sort((a, b) => a.title.localeCompare(b.title));

        return problems;
    }

    // Load the description, starter code and visible tests for the problem page.
    async getProblem(problemId: string): Promise<Problem> {
        const problemDir = this.getProblemDir(problemId);

        const metadata = await this.readProblemMetadata(problemDir);

        // Return an empty template for a missing file and report other read errors.
        // The editor uses a saved draft for that language when one exists.
        const templates = metadata.supportedLanguages.map(async (lang) => {
            const ext = lang === 'java' ? 'java' : 'py';
            const templatePath = path.join(problemDir, `template.${ext}`);
            try {
                return [lang, await readTextFile(templatePath)] as const;
            } catch (error) {
                if (!hasErrorCode(error, 'ENOENT')) throw error;
                return [lang, ''] as const;
            }
        });

        // Skip large hidden test files because the browser should never receive their contents.
        const [templateEntries, visibleTestcases, editorial] = await Promise.all([
            Promise.all(templates),
            this.readVisibleTestcases(problemDir),
            readTextFile(path.join(problemDir, 'editorial.md')).catch((error) => {
                if (hasErrorCode(error, 'ENOENT')) return undefined;
                throw error;
            }),
        ]);

        return {
            metadata,
            templates: Object.fromEntries(templateEntries) as Record<'java' | 'python3', string>,
            visibleTestcases: validateTestcases(visibleTestcases, metadata, false),
            editorial,
        };
    }

    // Load metadata and both testcase sets for Submit, without templates or the editorial.
    async getProblemForExecution(problemId: string): Promise<Pick<Problem, 'metadata' | 'visibleTestcases' | 'hiddenTestcases'>> {
        const problemDir = this.getProblemDir(problemId);
        const [metadata, visibleTestcases, hiddenTestcases] = await Promise.all([
            this.readProblemMetadata(problemDir),
            this.readVisibleTestcases(problemDir),
            this.readHiddenTestcases(problemDir),
        ]);

        return {
            metadata,
            visibleTestcases: validateTestcases(visibleTestcases, metadata, false),
            hiddenTestcases: validateTestcases(hiddenTestcases, metadata),
        };
    }

    // Run with custom input needs only the problem metadata because the user supplies the test case.
    async getProblemMetadata(problemId: string): Promise<ProblemMetadata> {
        return this.readProblemMetadata(this.getProblemDir(problemId));
    }

    // Load metadata and visible tests for Run without reading hidden testcase files.
    async getProblemForRun(problemId: string): Promise<Pick<Problem, 'metadata' | 'visibleTestcases'>> {
        const problemDir = this.getProblemDir(problemId);
        const [metadata, visibleTestcases] = await Promise.all([
            this.readProblemMetadata(problemDir),
            this.readVisibleTestcases(problemDir),
        ]);

        return { metadata, visibleTestcases: validateTestcases(visibleTestcases, metadata, false) };
    }

    // Check the supplied hidden tests before adding them to the set or replacing it.
    async importHiddenTestcases(
        problemId: string,
        request: HiddenTestcaseImportRequest
    ): Promise<HiddenTestcaseImportResponse> {
        if (!isRecord(request)) {
            throw invalidInput('Hidden testcase import request is required');
        }
        if (request.mode !== 'append' && request.mode !== 'replace') {
            throw invalidInput('Mode must be append or replace');
        }
        if (request.sourceType !== 'content' && request.sourceType !== 'projectPath') {
            throw invalidInput('Source type must be content or projectPath');
        }

        const problemDir = this.getProblemDir(problemId);
        return withStorageLock(problemDir, async () => {
            const metadata = await this.readProblemMetadata(problemDir, 'background');
            // Read a local file only after checking its path, or use JSON sent by the browser.
            const content = request.sourceType === 'content'
                ? request.content
                : request.projectPath
                    ? await this.readProjectRelativeFile(request.projectPath)
                    : undefined;

            if (typeof content !== 'string') {
                throw invalidInput(request.sourceType === 'content' ? 'Content is required' : 'Project path is required');
            }

            const incomingTestcases = this.parseHiddenTestcases(content, metadata);
            // Append checks the existing tests before combining them with the new ones.
            // Replace skips the old file so users can repair a damaged test set.
            const existingTestcases = request.mode === 'append'
                ? validateTestcases(await this.readHiddenTestcases(problemDir, 'background'), metadata)
                : [];
            const nextTestcases = [...existingTestcases, ...incomingTestcases];

            await writeJsonAtomic(path.join(problemDir, 'testcases_hidden.json'), nextTestcases);

            return {
                success: true,
                added: incomingTestcases.length,
                totalHidden: nextTestcases.length,
                mode: request.mode,
            };
        });
    }

    // Check the problem and its templates before creating a directory for the import.
    async saveProblem(problemId: string, data: {
        metadata: ProblemMetadata;
        templates: Record<string, string>;
        visibleTestcases: Testcase[];
    }): Promise<void> {
        const problemDir = this.getProblemDir(problemId);
        try {
            validateMetadata(data.metadata, problemId);
            validateTestcases(data.visibleTestcases, data.metadata, false);
            if (!isRecord(data.templates) || !data.metadata.supportedLanguages.every((language) =>
                typeof data.templates[language] === 'string' && Buffer.byteLength(data.templates[language], 'utf-8') <= MAX_DATA_BYTES)) {
                throw new Error('Each supported language requires a template no larger than 64 MB');
            }
        } catch (error) {
            throw invalidInput(error instanceof Error ? error.message : 'Invalid problem data');
        }
        await withStorageLock(problemDir, async () => {
            this.assertAvailable(problemId);
            await fs.mkdir(this.problemsDir, { recursive: true });
            await this.assertProblemDirectory(this.problemsDir);
            try {
                await fs.lstat(problemDir);
                // Reject duplicate IDs to preserve the existing templates, progress and hidden tests.
                throw Object.assign(new Error(`Problem "${problemId}" already exists`), { code: 'EEXIST' });
            } catch (error) {
                if (!hasErrorCode(error, 'ENOENT')) throw error;
            }
            const staging = await fs.mkdtemp(path.join(this.problemsDir, '.import-'));
            try {
                await writeJsonAtomic(path.join(staging, 'problem.json'), data.metadata);
                await writeJsonAtomic(path.join(staging, 'testcases_visible.json'), data.visibleTestcases);
                await writeJsonAtomic(path.join(staging, 'testcases_hidden.json'), []);
                for (const language of data.metadata.supportedLanguages) {
                    await fs.writeFile(path.join(staging, language === 'java' ? 'template.java' : 'template.py'), data.templates[language], 'utf-8');
                }
                // Publish the directory only after all files are written so readers never see a partial import.
                await fs.rename(staging, problemDir);
            } finally {
                await fs.rm(staging, { recursive: true, force: true });
            }
        });
    }

    // Return null for an existing problem that has no saved progress yet.
    async getProgress(problemId: string): Promise<ProblemProgress | null> {
        await this.assertProblemDirectory(this.getProblemDir(problemId));
        return this.practice.progress(problemId)[problemId] ?? null;
    }

    // Check again after waiting for the lock because another request may have deleted the problem.
    async saveProgress(problemId: string, progress: ProblemProgress): Promise<void> {
        const dir = this.getProblemDir(problemId);
        await withStorageLock(dir, async () => {
            this.assertAvailable(problemId);
            await this.assertProblemDirectory(dir);
            this.practice.saveDrafts(problemId, progress);
        });
    }

    // Include every saved draft and solve record when the caller asks for full progress.
    async getAllProgress(): Promise<Record<string, ProblemProgress>> {
        return this.practice.progress();
    }

    // Check for retries and record each new submission under the same lock used for deletion.
    async admitSubmission(request: IdentifiedSubmit, takeSlot: () => void) {
        const dir = this.getProblemDir(request.problemId);
        return withStorageLock(dir, async () => {
            this.assertAvailable(request.problemId);
            const existing = this.practice.replay(request);
            if (existing) return { existing };
            takeSlot();
            const problem = await this.getProblemForExecution(request.problemId);
            if (!problem.metadata.supportedLanguages.includes(request.language)) throw new RequestError('Language is not supported by this problem');
            if (!problem.visibleTestcases.length && !problem.hiddenTestcases?.length) throw new RequestError('Problem has no testcases');
            // Recheck the ID because a submission for another problem could have claimed it during the file reads.
            const concurrent = this.practice.replay(request);
            if (concurrent) return { existing: concurrent };
            this.practice.begin(request);
            return { problem };
        });
    }

    // Move the problem aside before removing its history so a restart can resume either step.
    private async finishDeletion(id: string, token: string): Promise<void> {
        this.validateProblemId(id);
        if (PROTECTED_PROBLEMS.has(id) || !/^[0-9a-f-]{36}$/.test(token)) throw new Error('Invalid deletion journal');
        await this.assertProblemDirectory(this.problemsDir);
        const source = path.join(this.problemsDir, id);
        const staged = path.join(this.problemsDir, '.delete-' + token);
        // A missing directory may mean an earlier cleanup finished that step before a crash.
        const inspect = async (dir: string) => {
            try { await this.assertProblemDirectory(dir); return true; }
            catch (error) { if (hasErrorCode(error, 'ENOENT')) return false; throw error; }
        };
        if (await inspect(source)) {
            if (await inspect(staged)) throw new Error(`Conflicting directories while deleting ${id}`);
            await fs.rename(source, staged);
        }
        this.practice.deleteProgress(id);
        if (await inspect(staged)) await fs.rm(staged, { recursive: true });
        this.practice.finishDeletion(id);
    }

    // Save a token before changing any files and reuse it if an earlier deletion stopped halfway.
    async deleteProblem(problemId: string): Promise<void> {
        this.validateProblemId(problemId);
        if (PROTECTED_PROBLEMS.has(problemId)) throw new RequestError('Cannot delete built-in problems', 403);
        const dir = path.join(this.problemsDir, problemId);
        await withStorageLock(dir, async () => {
            let token = this.practice.deletionToken(problemId);
            if (!token) {
                await this.assertProblemDirectory(dir);
                token = this.practice.beginDeletion(problemId);
            }
            await this.finishDeletion(problemId, token);
        });
    }
}
