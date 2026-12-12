import { parseJson, stringifyJson } from '../backend/src/shared/json';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ProblemService } from '../backend/src/services/problemService';
import { MAX_DATA_BYTES, readTextFile, writeJsonAtomic } from '../backend/src/services/storage';
import { ProblemMetadata, ProblemProgress } from '../backend/src/types';

const metadata: ProblemMetadata = {
    id: 'example', title: 'Example', difficulty: 'Easy', tags: [], description: '', examples: [], constraints: [],
    supportedLanguages: ['python3'], functionSignatures: { java: '', python3: 'def solve(self, n: int) -> int' },
    functionName: 'solve', params: [{ name: 'n', type: 'int' }], returnType: 'int',
};
const data = { metadata, templates: { python3: 'class Solution: pass' }, visibleTestcases: [{ input: { n: 1 }, output: 1 }] };
const progress: ProblemProgress = {
    status: 'attempted', code: { python3: 'pass' }, selectedLanguage: 'python3', lastUpdated: '2026-09-21T00:00:00.000Z',
};

test('storage protects existing data and serializes concurrent mutations', async t => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'justcode-storage-'));
    const service = await ProblemService.open(root);
    // Share one database between two services that can write to the same problem directory.
    const secondService = new ProblemService(root, service.practice);
    const problemDir = path.join(root, 'problems', 'example');
    const hiddenFile = path.join(problemDir, 'testcases_hidden.json');
    const progressFile = path.join(problemDir, 'progress.json');
    try {
        await service.saveProblem('example', data);
        await t.test('concurrent append calls across service instances retain every testcase', async () => {
            // Alternate writers and give every case a unique value so a lost update is easy to spot.
            await Promise.all(Array.from({ length: 20 }, (_, n) => (n % 2 ? service : secondService).importHiddenTestcases('example', {
                mode: 'append', sourceType: 'content', content: JSON.stringify([{ input: { n }, output: n }]),
            })));
            const cases = JSON.parse(await fs.readFile(hiddenFile, 'utf-8'));
            assert.equal(cases.length, 20);
            assert.deepEqual(cases.map((item: { output: number }) => item.output).sort((a: number, b: number) => a - b),
                Array.from({ length: 20 }, (_, n) => n));
        });
        await t.test('duplicate imports retain hidden cases, templates, and progress', async () => {
            await service.saveProgress('example', progress);
            const files = [hiddenFile, path.join(problemDir, 'template.py')];
            // Check that a duplicate import leaves the contents of both files unchanged.
            const before = await Promise.all(files.map(file => fs.readFile(file, 'utf-8')));
            await assert.rejects(service.saveProblem('example', data), { code: 'EEXIST' });
            assert.deepEqual(await Promise.all(files.map(file => fs.readFile(file, 'utf-8'))), before);
            assert.deepEqual(await service.getProgress('example'), progress);
        });
        await t.test('invalid imports do not publish partial problem directories', async () => {
            // Reject both missing cases and a difficulty stored in the wrong format.
            await assert.rejects(service.saveProblem('invalid', { ...data, metadata: { ...metadata, id: 'invalid' }, visibleTestcases: [] }), { code: 'EINVAL' });
            await assert.rejects(service.saveProblem('invalid', { ...data, metadata: { ...metadata, id: 'invalid', difficulty: ['Easy'] } as unknown as ProblemMetadata }), { code: 'EINVAL' });
            assert.deepEqual(await fs.readdir(path.join(root, 'problems')), ['example']);
        });
        await t.test('template write failure removes staging files without publishing a partial problem', async () => {
            const originalWrite = fs.writeFile;
            // Fail only the template write so the service has to clean up an incomplete import.
            const write = t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof fs.writeFile>) => {
                if (String(args[0]).endsWith('template.py')) throw new Error('simulated template write failure');
                return originalWrite(...args);
            });
            try {
                await assert.rejects(service.saveProblem('partial', { ...data, metadata: { ...metadata, id: 'partial' } }), /simulated template write failure/);
                assert.deepEqual(await fs.readdir(path.join(root, 'problems')), ['example']);
            } finally {
                write.mock.restore();
            }
        });
        await t.test('every problem reader rejects invalid visible cases on disk', async () => {
            const visibleFile = path.join(problemDir, 'testcases_visible.json');
            const original = await fs.readFile(visibleFile);
            try {
                // Corrupt the saved file directly to bypass checks that normally run during import.
                for (const invalid of [[], [{ input: { n: 1 } }], [{ input: { x: 1 }, output: 1 }]]) {
                    await fs.writeFile(visibleFile, JSON.stringify(invalid));
                    assert.deepEqual(await service.getAllProblems(), []);
                    await assert.rejects(service.getProblem('example'), /Testcase/);
                    await assert.rejects(service.getProblemForRun('example'), /Testcase/);
                    await assert.rejects(service.getProblemForExecution('example'), /Testcase/);
                }
            } finally {
                await fs.writeFile(visibleFile, original);
            }
        });
        await t.test('corrupt hidden cases block judging and append, while detail and run stay available', async () => {
            await fs.writeFile(hiddenFile, '[{"input":{"n":1}}]');
            await assert.rejects(service.getProblemForExecution('example'), /output field/);
            await assert.rejects(service.importHiddenTestcases('example', {
                mode: 'append', sourceType: 'content', content: '[{"input":{"n":2},"output":2}]',
            }), /output field/);
            // Test broken JSON separately from a valid JSON object that lacks an answer.
            await fs.writeFile(hiddenFile, '{broken');
            await assert.rejects(service.getProblemForExecution('example'));
            await assert.rejects(service.importHiddenTestcases('example', {
                mode: 'append', sourceType: 'content', content: '[{"input":{"n":2},"output":2}]',
            }));
            assert.equal(await fs.readFile(hiddenFile, 'utf-8'), '{broken');
            assert.equal((await service.getProblemForRun('example')).visibleTestcases.length, 1);
            assert.equal('hiddenTestcases' in await service.getProblem('example'), false);
            // Replacing the whole file should recover the problem without reading the damaged cases.
            await service.importHiddenTestcases('example', { mode: 'replace', sourceType: 'content', content: '[{"input":{"n":2},"output":2}]' });
            assert.equal((await service.getProblemForExecution('example')).hiddenTestcases?.length, 1);
        });
        await t.test('after migration only SQLite changes when saving progress', async () => {
            // Mark the old progress file so any accidental write to it is visible.
            await fs.writeFile(progressFile, 'original snapshot');
            await service.saveProgress('example', progress);
            assert.deepEqual(await service.getProgress('example'), progress);
            assert.equal(await fs.readFile(progressFile, 'utf-8'), 'original snapshot');
        });
        await t.test('unrelated directories do not prevent listing valid progress', async () => {
            // An extra directory on disk should never create a practice record.
            await fs.mkdir(path.join(root, 'problems', 'NOT-A-PROBLEM'));
            assert.deepEqual(Object.keys(await service.getAllProgress()), ['example']);
        });
        await t.test('invalid parameter shapes, paths and symlinks are rejected without outside writes', async () => {
            await assert.rejects(service.importHiddenTestcases('example', { mode: 'append', sourceType: 'content', content: '[{"input":{},"output":1}]' }), { code: 'EINVAL' });
            await assert.rejects(service.getProblemMetadata('../example'), { code: 'EINVAL' });
            await assert.rejects(service.importHiddenTestcases('example', {
                mode: 'replace', sourceType: 'projectPath', projectPath: '.',
            }), { code: 'EINVAL' });
            await assert.rejects(service.deleteProblem('EXAMPLE'), { code: 'EINVAL' });
            assert.equal((await service.getProblemMetadata('example')).id, 'example');
            // Point a problem link outside the problems directory and check that its target stays intact.
            const outside = path.join(root, 'outside');
            await fs.mkdir(outside);
            await fs.writeFile(path.join(outside, 'progress.json'), 'outside');
            await fs.symlink(outside, path.join(root, 'problems', 'linked'));
            await assert.rejects(service.saveProgress('linked', progress));
            await assert.rejects(service.deleteProblem('linked'));
            assert.equal(await fs.readFile(path.join(outside, 'progress.json'), 'utf-8'), 'outside');
            await fs.rm(hiddenFile);
            await fs.symlink(path.join(outside, 'progress.json'), hiddenFile);
            await assert.rejects(service.getProblemForExecution('example'));
            await assert.rejects(service.importHiddenTestcases('example', {
                mode: 'replace', sourceType: 'projectPath', projectPath: path.relative(root, path.join(tmpdir(), 'outside-project.json')),
            }));
        });
    } finally {
        service.practice.close();
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('large file reads within one group do not overlap and a failure releases the next one', async t => {
    let attempts = 0;
    let active = 0;
    let peak = 0;
    // Report the largest allowed file size while returning just two bytes on successful reads.
    t.mock.method(fs, 'open', async () => ({
        stat: async () => ({ isFile: () => true, size: MAX_DATA_BYTES }),
        // Delay each read to expose any overlap and fail the first one to test recovery.
        readFile: async () => {
            const attempt = ++attempts;
            peak = Math.max(peak, ++active);
            await new Promise(resolve => setTimeout(resolve, 10));
            active--;
            if (attempt === 1) throw new Error('read failed');
            return Buffer.from('ok');
        },
        close: async () => {},
    }));
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => readTextFile('package.json')));
    assert.equal(peak, 1);
    assert.equal(results.filter(r => r.status === 'rejected').length, 1);
    assert.equal(results.filter(r => r.status === 'fulfilled' && r.value === 'ok').length, 3);
});

for (const operation of ['catalog', 'import'] as const) {
    test(`a stalled ${operation} read allows opening, running and submitting another problem`, async t => {
        const root = await fs.mkdtemp(path.join(tmpdir(), 'justcode-concurrent-'));
        const service = await ProblemService.open(root);
        const started = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const open = fs.open;
        let background: Promise<number> | undefined;
        try {
            await service.saveProblem('slow', { ...data, metadata: { ...metadata, id: 'slow' } });
            await service.saveProblem('example', data);
            // Make both files appear large, then pause only the background read for the slow problem.
            t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
                const file = await open(...args);
                if (path.basename(String(args[0])) === 'testcases_visible.json') {
                    t.mock.method(file, 'stat', async () => ({ size: MAX_DATA_BYTES, isFile: () => true }));
                    if (String(args[0]).endsWith(path.join('slow', 'testcases_visible.json'))) {
                        const read = file.readFile.bind(file);
                        t.mock.method(file, 'readFile', async () => { started.resolve(); await release.promise; return read(); });
                    }
                }
                return file;
            });
            // Limit the wait to five seconds so a blocked read fails the test without hanging it.
            let timedOut = false;
            const watchdog = setTimeout(() => {
                timedOut = true;
                started.resolve();
                release.resolve();
            }, 5000);
            t.after(() => clearTimeout(watchdog));
            background = operation === 'catalog'
                ? service.getAllProblems().then(problems => problems.length)
                : service.importHiddenTestcases('slow', {
                    sourceType: 'projectPath', projectPath: 'problems/slow/testcases_visible.json', mode: 'append',
                }).then(result => result.totalHidden);
            await started.promise;
            assert.deepEqual((await service.getProblem('example')).visibleTestcases, data.visibleTestcases);
            assert.deepEqual((await service.getProblemForRun('example')).visibleTestcases, data.visibleTestcases);
            const request = { problemId: 'example', language: 'python3' as const, code: 'pass', submissionId: randomUUID() };
            const admission = await service.admitSubmission(request, () => {});
            assert.deepEqual(admission.problem?.visibleTestcases, data.visibleTestcases);
            assert.equal(timedOut, false);
            release.resolve();
            assert.equal(await background, operation === 'catalog' ? 2 : 1);
        } finally {
            release.resolve();
            await background;
            service.practice.close();
            await fs.rm(root, { recursive: true, force: true });
        }
    });
}

test('large UTF-8 files retain multibyte characters across read boundaries', async () => {
    const directory = await fs.mkdtemp(path.join(tmpdir(), 'justcode-utf8-'));
    const file = path.join(directory, 'editorial.md');
    try {
        // Start a Chinese character one byte before the 4 MiB boundary to test decoding across reads.
        const content = 'a'.repeat(4 * 1024 * 1024 - 1) + '中文😀' + 'b'.repeat(512 * 1024 - 10) + '😀';
        await fs.writeFile(file, content);
        assert.equal(await readTextFile(file), content);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test('failed atomic replacement keeps the previous file and removes temporary output', async t => {
    const directory = await fs.mkdtemp(path.join(tmpdir(), 'justcode-atomic-'));
    const file = path.join(directory, 'data.json');
    try {
        await writeJsonAtomic(file, { original: true });
        // Fail the rename after the replacement has been written to a temporary file.
        const rename = t.mock.method(fs, 'rename', async () => { throw new Error('simulated rename failure'); });
        await assert.rejects(writeJsonAtomic(file, { replacement: true }), /simulated rename failure/);
        rename.mock.restore();
        assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf-8')), { original: true });
        assert.deepEqual(await fs.readdir(directory), ['data.json']);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});


test('storage and hidden imports preserve exact large integer tokens', async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'justcode-exact-storage-'));
    const service = await ProblemService.open(root);
    // Use the largest Java long and a smaller integer that JavaScript would round.
    const largeMetadata = { ...metadata, params: [{ name: 'n', type: 'long' }], returnType: 'long' };
    const testcase = parseJson('{"input":{"n":9223372036854775807},"output":9223372036854775807}');
    try {
        await service.saveProblem('example', { ...data, metadata: largeMetadata, visibleTestcases: [testcase] as typeof data.visibleTestcases });
        const problem = await service.getProblemForRun('example');
        assert.equal(problem.visibleTestcases[0].input.n, 9223372036854775807n);
        assert.equal(problem.visibleTestcases[0].output, 9223372036854775807n);
        await service.importHiddenTestcases('example', { mode: 'append', sourceType: 'content', content: '[{"input":{"n":9007199254740993},"output":9007199254740993}]' });
        const loaded = await service.getProblemForExecution('example');
        assert.equal(loaded.hiddenTestcases?.[0].output, 9007199254740993n);
        assert.match(await fs.readFile(path.join(root, 'problems/example/testcases_hidden.json'), 'utf8'), /9007199254740993/);
        assert.deepEqual(parseJson(stringifyJson(loaded.visibleTestcases)), loaded.visibleTestcases);
    } finally { service.practice.close(); await fs.rm(root, { recursive: true, force: true }); }
});
