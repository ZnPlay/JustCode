import axios from 'axios';
import type { ActivityFilter, DailyActivity, SubmissionDetail, SubmissionPage } from '../../../backend/src/shared/activity';
import { parseJson, stringifyJson } from '../../../backend/src/shared/json';
import {
    ExecutionResult,
    HiddenTestcaseImportRequest,
    HiddenTestcaseImportResponse,
    Language,
    Problem,
    ProblemMetadata,
    ProblemProgress,
} from '../types';
import { createProgressPersistence } from './progressPersistence';

// Vite forwards local requests from /api to the backend.
// Other hosts must also serve or forward /api on the same origin as the app.
const apiClient = axios.create({
    baseURL: '/api',
    timeout: 30000,
    headers: { 'Content-Type': 'application/json' },
    // Use the shared JSON parser and writer to avoid rounding large integers.
    transformRequest: [(data) => data === undefined ? undefined : stringifyJson(data)],
    transformResponse: [(data) => typeof data === 'string' && data.length ? parseJson(data) : data],
});

// Only Submit can mark a problem as solved, so draft saves omit solve history.
const progressPersistence = createProgressPersistence(async (id, progress) => {
    const { code, selectedLanguage, status } = progress;
    await apiClient.put(`/progress/${encodeURIComponent(id)}`, { code, selectedLanguage, status: status === 'none' ? 'none' : 'attempted' });
});

// Prefer the server's explanation, then the local error message, then the fallback.
export function getApiErrorMessage(error: unknown, fallback: string): string {
    if (axios.isAxiosError(error) && typeof error.response?.data?.error === 'string') {
        return error.response.data.error;
    }
    return error instanceof Error && error.message ? error.message : fallback;
}

// This error means the server has already recorded a failed or interrupted submission.
class RecordedSubmissionError extends Error {}

// Allow a retry after a lost response or a temporary server failure without a recorded state.
export function canRetrySubmission(error: unknown): boolean {
    if (error instanceof RecordedSubmissionError) return false;
    if (!axios.isAxiosError(error) || !error.response) return true;
    return !error.response.data?.state && (error.response.status === 429 || error.response.status >= 500);
}

export const problemsApi = {
    // Load the problem list without downloading templates or test cases.
    async getProblems(signal?: AbortSignal): Promise<ProblemMetadata[]> {
        const response = await apiClient.get('/problems', { signal });
        return response.data;
    },

    // Fetch the editor templates, visible cases and description together for one problem.
    async getProblem(id: string, signal?: AbortSignal): Promise<Problem> {
        const response = await apiClient.get(`/problems/${encodeURIComponent(id)}`, { signal });
        return response.data;
    },

    // Run checks visible cases or executes one custom input without adding to submission history.
    async runCode(
        problemId: string,
        code: string,
        language: Language,
        inputMode: 'visible' | 'custom',
        customInput?: string,
        signal?: AbortSignal
    ): Promise<ExecutionResult> {
        // The judge allows 60 seconds for compilation and tests.
        // Allow extra time for setup, cleanup and network delays.
        const response = await apiClient.post('/run', {
            problemId, code, language, inputMode, customInput,
        }, { signal, timeout: 75000 });
        return response.data;
    },

    // Submit also checks hidden cases and records the attempt under the supplied ID.
    async submitCode(problemId: string, code: string, language: Language, submissionId: string, signal: AbortSignal): Promise<ExecutionResult> {
        const response = await apiClient.post('/submit', { problemId, code, language, submissionId }, { signal, timeout: 75000 });
        if (response.data.status) return response.data;
        // A retry may find the original submission still running, so check its progress by ID.
        if (response.data.state === 'running') {
            const deadline = Date.now() + 75000;
            while (!signal.aborted && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 500));
                const detail = await this.submission(submissionId, signal);
                if (detail.result) return detail.result;
                if (detail.state !== 'running') throw new RecordedSubmissionError(detail.error ?? detail.state);
            }
        }
        if (response.data.state === 'error' || response.data.state === 'interrupted') {
            throw new RecordedSubmissionError(response.data.error ?? response.data.state);
        }
        throw new Error('Submission has not completed. Check Activity or retry.');
    },

    // Save the browser's timing separately from the time the server spent judging.
    async saveTiming(id: string, submitDurationMs: number, durationMs?: number): Promise<void> {
        await apiClient.patch(`/submissions/${encodeURIComponent(id)}/timing`, { submitDurationMs, durationMs });
    },

    // Load one submission with its code and result when available.
    async submission(id: string, signal?: AbortSignal): Promise<SubmissionDetail> {
        return (await apiClient.get(`/submissions/${encodeURIComponent(id)}`, { signal })).data;
    },

    // Fetch one page of summaries so the history table can omit large code samples.
    async submissions(filter: ActivityFilter, page: number, signal: AbortSignal): Promise<SubmissionPage> {
        return (await apiClient.get('/submissions', { params: { ...filter, page }, signal })).data;
    },

    // Request daily totals for the full date range in the user's time zone.
    async daily(filter: ActivityFilter, signal: AbortSignal): Promise<DailyActivity> {
        return (await apiClient.get('/stats/daily', { params: filter, signal })).data;
    },

    // Fetch saved progress from the server without merging drafts held in this tab.
    async savedProgress(id: string, signal?: AbortSignal): Promise<ProblemProgress | null> {
        return (await apiClient.get(`/progress/${encodeURIComponent(id)}`, { signal })).data;
    },

    // Ask the backend to import the public examples and templates from a LeetCode URL.
    async importProblem(url: string): Promise<{ success: boolean; problemId: string; title: string }> {
        const response = await apiClient.post('/import-problem', { url });
        return response.data;
    },

    // Append hidden cases to this problem or replace its current set.
    async importHiddenTestcases(
        id: string,
        request: HiddenTestcaseImportRequest
    ): Promise<HiddenTestcaseImportResponse> {
        const response = await apiClient.post(`/problems/${encodeURIComponent(id)}/hidden-testcases`, request);
        return response.data;
    },

    // Restore any unsaved edits in this tab before falling back to the saved draft.
    async getProgress(id: string, signal?: AbortSignal): Promise<ProblemProgress | null> {
        return progressPersistence.read(id, () => this.savedProgress(id, signal));
    },

    // Request just the status of each problem to avoid downloading every draft.
    async getProblemStatuses(signal?: AbortSignal): Promise<Record<string, ProblemProgress['status']>> {
        return progressPersistence.readStatuses(async () => {
            const response = await apiClient.get('/progress', { params: { view: 'status' }, signal });
            return response.data;
        });
    },

    saveProgress: progressPersistence.save,
    waitForSaves: progressPersistence.waitForSaves,
    hasUnsavedProgress: progressPersistence.hasUnsavedDrafts,

    // Wait for pending saves so an earlier write cannot undo the deletion.
    async deleteProblem(id: string): Promise<void> {
        await progressPersistence.remove(id, async () => {
            await apiClient.delete(`/problems/${encodeURIComponent(id)}`);
        });
    },
};
