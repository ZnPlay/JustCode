import { stringifyJson } from '../shared/json';
import { constants, promises as fs } from 'fs';
import { randomUUID } from 'crypto';
import * as path from 'path';

// Allow the bundled large sorting test data to fit within the local file-size limit.
export const MAX_DATA_BYTES = 64 * 1024 * 1024;

export function hasErrorCode(error: unknown, code: string): boolean {
    return error instanceof Error && 'code' in error && error.code === code;
}

export function invalidInput(message: string): Error & { code: string } {
    return Object.assign(new Error(message), { code: 'EINVAL' });
}

const READ_BATCH_SIZE = 16;
const largeRead = { background: Symbol('background read'), interactive: Symbol('interactive read') };
export type ReadGroup = keyof typeof largeRead;

// Coordinate per-problem mutations and large reads across service instances in this process.
const locks = new Map<string | symbol, Promise<void>>();

export async function withStorageLock<T>(key: string | symbol, action: () => Promise<T>): Promise<T> {
    const previous = locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    locks.set(key, current);
    await previous;
    try {
        return await action();
    } finally {
        release();
        if (locks.get(key) === current) locks.delete(key);
    }
}

export async function readTextFile(filePath: string, group: ReadGroup = 'interactive'): Promise<string> {
    const entry = await fs.lstat(filePath);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Data path must point to a regular file');
    // O_NOFOLLOW rejects a final path component replaced by a symlink after lstat.
    const file = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_DATA_BYTES) {
            throw new Error('Data file must be a regular file no larger than 64 MB');
        }
        // Keep an interactive read available during catalog scans and testcase imports.
        if (stat.size > MAX_DATA_BYTES / READ_BATCH_SIZE) {
            return await withStorageLock(largeRead[group], async () => (await file.readFile()).toString('utf8'));
        }
        return await file.readFile('utf8');
    } finally {
        await file.close();
    }
}

// Limit concurrent reads so a large problem library does not open every file at once.
export async function mapInBatches<T, U>(items: T[], read: (item: T) => Promise<U>): Promise<U[]> {
    const results: U[] = [];
    for (let offset = 0; offset < items.length; offset += READ_BATCH_SIZE) {
        results.push(...await Promise.all(items.slice(offset, offset + READ_BATCH_SIZE).map(read)));
    }
    return results;
}

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
    const content = stringifyJson(value, 4);
    if (Buffer.byteLength(content, 'utf-8') > MAX_DATA_BYTES) {
        throw invalidInput('Data file cannot exceed 64 MB');
    }
    const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomUUID()}.tmp`);
    try {
        const file = await fs.open(temporaryPath, 'wx', 0o600);
        try {
            await file.writeFile(content, 'utf-8');
            await file.sync();
        } finally {
            await file.close();
        }
        // Rename within the same directory so readers see either the complete old JSON or the complete new JSON.
        await fs.rename(temporaryPath, filePath);
    } finally {
        await fs.rm(temporaryPath, { force: true });
    }
}
