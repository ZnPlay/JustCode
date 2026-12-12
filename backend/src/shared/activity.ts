import type { ExecutionResult, Language } from '../types';

// The state tracks whether judging finished, even when the answer was wrong.
export type SubmissionState = 'running' | 'completed' | 'error' | 'interrupted';
// A stored verdict always includes the number of passed tests and the total.
export type Judgement = ExecutionResult & { passedTestcases: number; totalTestcases: number };

// Keep code and individual test results out of the history list to limit the size of each page.
export interface SubmissionSummary {
    id: string;
    problemId: string;
    language: Language;
    submittedAt: string;
    finishedAt: string | null;
    state: SubmissionState;
    verdict: Judgement['status'] | null;
    passedTestcases: number | null;
    totalTestcases: number | null;
    // The server times judging, while the browser times the request and the entire attempt.
    judgeDurationMs: number | null;
    submitDurationMs: number | null;
    durationMs: number | null;
    source: 'submit' | 'legacy';
}

// Older imports can have an accepted verdict without saved code or individual results.
export interface SubmissionDetail extends SubmissionSummary {
    code: string | null;
    result: Judgement | null;
    error: string | null;
}

// Interpret both ends of the date range as calendar days in the selected time zone.
export interface ActivityFilter {
    timezone: string;
    from?: string;
    to?: string;
    problemId?: string;
    language?: Language;
}

// The total covers all matching submissions, including those on other pages.
export interface SubmissionPage {
    items: SubmissionSummary[];
    total: number;
    page: number;
    limit: number;
}

// Count every submission but count each problem only once per group.
export interface ActivityCounts {
    submissions: number;
    accepted: number;
    practicedProblems: number;
    solvedProblems: number;
}

// The totals count distinct problems across the full range, even if they appear on several days.
export interface DailyActivity {
    days: (ActivityCounts & { date: string })[];
    totals: ActivityCounts;
    hasLegacy: boolean;
}
