import type { ProblemProgress } from '../types';

// Keep a separate save queue for each problem so changing pages preserves the order of edits.
// Reads wait for pending saves and prefer the latest unsaved draft.
export function createProgressPersistence(
    write: (id: string, progress: ProblemProgress) => Promise<void>
) {
    const pending = new Map<string, Promise<void>>();
    // Reloading the tab clears these drafts from memory.
    const drafts = new Map<string, ProblemProgress>();

    // Wait for one problem's saves or all pending saves when no ID is supplied.
    const wait = async (id?: string) => {
        const requests = id === undefined ? [...pending.values()] : [pending.get(id)];
        // A failed save still leaves a draft that callers can read.
        await Promise.all(requests.map(request => request?.catch(() => undefined)));
    };

    return {
        // Keep the latest draft available while older edits finish saving.
        async save(id: string, progress: ProblemProgress): Promise<void> {
            drafts.set(id, progress);
            // Continue saving new edits even if the previous request failed.
            const request = (pending.get(id) ?? Promise.resolve())
                .catch(() => undefined)
                .then(() => write(id, progress));
            pending.set(id, request);
            try {
                await request;
                // An edit made during this request still needs to be saved.
                if (drafts.get(id) === progress) drafts.delete(id);
            } finally {
                // Leave any newer request in the queue so readers can wait for it.
                if (pending.get(id) === request) pending.delete(id);
            }
        },

        // Before reloading, wait for all saves and report the first problem with an unsaved draft.
        async waitForSaves(): Promise<string | undefined> {
            while (pending.size) await wait();
            return drafts.keys().next().value;
        },

        // Combine any unsaved code with the latest solve history from the server.
        async read(id: string, load: () => Promise<ProblemProgress | null>) {
            await wait(id);
            const draft = drafts.get(id);
            if (!draft) return load();
            // Submit can succeed even when a draft save fails.
            try {
                const saved = await load();
                if (saved?.status === 'solved') return { ...draft, status: saved.status, solveRecords: saved.solveRecords };
            } catch {
                // The unsaved editor text is still available offline.
            }
            return draft;
        },

        // Reflect local edits in the problem list without undoing a confirmed solve.
        async readStatuses(load: () => Promise<Record<string, ProblemProgress['status']>>) {
            await wait();
            const statuses = { ...await load() };
            for (const [id, draft] of drafts) {
                if (statuses[id] !== 'solved') statuses[id] = draft.status;
            }
            return statuses;
        },

        // Keep the draft until the server confirms deletion.
        async remove(id: string, remove: () => Promise<void>) {
            await wait(id);
            await remove();
            drafts.delete(id);
        },

        // The browser can warn about one problem or any unsaved draft in this tab.
        hasUnsavedDrafts: (id?: string) => id === undefined ? drafts.size > 0 : drafts.has(id),
    };
}
