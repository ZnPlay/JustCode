import { stringifyJson } from '../shared/json';
import { constants, promises as fs } from 'fs';
import { randomUUID } from 'crypto';
import * as path from 'path';

// Set the file size limit high enough to load the bundled sorting tests.
export const MAX_DATA_BYTES = 64 * 1024 * 1024;

// Check the error code so callers can treat missing files differently from other read failures.
export function hasErrorCode(error: unknown, code: string): boolean {
    return error instanceof Error && 'code' in error && error.code === code;
}

// Mark invalid data with EINVAL so the API can return a 400 response.
export function invalidInput(message: string): Error & { code: string } {
    return Object.assign(new Error(message), { code: 'EINVAL' });
}

const READ_BATCH_SIZE = 16;
// Give background jobs and interactive requests separate queues for large files.
const largeRead = { background: Symbol('background read'), interactive: Symbol('interactive read') };
// The caller chooses a queue based on whether the user is waiting for the result.
export type ReadGroup = keyof typeof largeRead;

// All service instances in this process share the same locks.
const locks = new Map<string | symbol, Promise<void>>();

// Run actions for the same key in order and let unrelated actions proceed independently.
export async function withStorageLock<T>(key: string | symbol, action: () => Promise<T>): Promise<T> {
    const previous = locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    locks.set(key, current);
    await previous;
    try {
        return await action();
    } finally {
        // Wake the next caller even if this action failed, and keep any newer lock in the map.
        release();
        if (locks.get(key) === current) locks.delete(key);
    }
}

// Read only regular files and check the size on the open file before loading it into memory.
export async function readTextFile(filePath: string, group: ReadGroup = 'interactive'): Promise<string> {
    // Check the path itself so an existing symbolic link is rejected before the file is opened.
    const entry = await fs.lstat(filePath);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Data path must point to a regular file');
    // On supported platforms, O_NOFOLLOW also rejects a link swapped in after the first check.
    const file = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_DATA_BYTES) {
            throw new Error('Data file must be a regular file no larger than 64 MB');
        }
        // Limit large reads to one per queue so a catalog scan cannot block an interactive read.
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

// Write and flush a temporary file before replacing the original JSON.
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
        // Renaming in the same directory lets readers see a complete file even during an update.
        await fs.rename(temporaryPath, filePath);
    } finally {
        await fs.rm(temporaryPath, { force: true });
    }
}
