// Keep these handwritten API types in sync with backend/src/types.ts.
export type Language = 'java' | 'python3';

// Each parameter links an input key to the type the solution expects.
export interface ParamInfo {
    name: string;
    // The runner uses this label to interpret the input value.
    type: string;
}

// The list and editor share the problem details and supported languages.
export interface ProblemMetadata {
    id: string;
    title: string;
    difficulty: 'Easy' | 'Medium' | 'Hard';
    tags: string[];
    description: string;
    examples: Array<{
        input: string;
        output: string;
        explanation?: string;
    }>;
    constraints: string[];
    supportedLanguages: Language[];
    functionSignatures: Record<Language, string>;
    functionName?: string;
    params?: ParamInfo[];
    returnType?: string;
}

// Each case pairs named inputs with the expected return value.
export interface Testcase {
    input: Record<string, unknown>;
    output: unknown;
}

// The browser receives the starter code and visible cases while hidden cases stay on the server.
export interface Problem {
    metadata: ProblemMetadata;
    templates: Record<Language, string>;
    visibleTestcases: Testcase[];
    editorial?: string;
}

// Hidden failures include only the case number, status and timing.
export interface TestcaseResult {
    index: number;
    status: 'Passed' | 'Failed' | 'Error' | 'Timeout';
    input?: unknown;
    expected?: unknown;
    actual?: unknown;
    errorMessage?: string;
    executionTime?: number;
}

// Monaco counts source lines and columns starting at one.
export interface CompilationError {
    file: string;
    line: number;
    column: number;
    message: string;
    severity: 'error' | 'warning';
}

// Run and Submit share this result format, including errors that occur before any test runs.
export interface ExecutionResult {
    status: 'AC' | 'WA' | 'CE' | 'RE' | 'TLE';
    message?: string;
    testcaseResults: TestcaseResult[];
    totalTestcases: number;
    passedTestcases: number;
    // Monaco uses these locations to highlight compilation errors in the editor.
    compilationErrors?: CompilationError[];
    // The backend limits debug text from standard output and groups it by visible case under [Testcase n].
    // It omits output from hidden cases.
    debugOutput?: string;
}

// An import can keep the existing hidden cases or replace them.
export type HiddenTestcaseImportMode = 'append' | 'replace';
// The backend accepts JSON text or a file path relative to the project.
export type HiddenTestcaseSourceType = 'content' | 'projectPath';

// Send the field selected by sourceType along with the requested import mode.
export interface HiddenTestcaseImportRequest {
    sourceType: HiddenTestcaseSourceType;
    content?: string;
    projectPath?: string;
    mode: HiddenTestcaseImportMode;
}

// The response distinguishes the newly imported cases from the total after the import.
export interface HiddenTestcaseImportResponse {
    success: true;
    added: number;
    // This count includes any earlier cases kept in append mode.
    totalHidden: number;
    mode: HiddenTestcaseImportMode;
}

// Editing counts as an attempt, and an accepted submission marks the problem as solved.
export type ProblemStatus = 'none' | 'attempted' | 'solved';

// This summary records an accepted submission's timings and results without its source code.
export interface SolveRecord {
    id: string;
    // This timestamp records when the submission was accepted in UTC.
    solvedAt: string;
    // The attempt includes idle time and the wait for the accepted submission.
    durationMs?: number;
    // The browser measures the entire request, including compilation, tests and network delays.
    // Older progress files may lack this measurement.
    submitDurationMs?: number;
    language: Language;
    passedTestcases: number;
    totalTestcases: number;
}

// Reopening a problem restores the selected language, draft code and any solve history.
export interface ProblemProgress {
    status: ProblemStatus;
    // Keep a draft for each language so switching languages preserves the other draft.
    code: Record<string, string>;
    selectedLanguage: Language;
    solveRecords?: SolveRecord[];
    // The backend assigns this ISO timestamp when it validates a save request.
    lastUpdated: string;
}
