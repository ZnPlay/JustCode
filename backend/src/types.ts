// Use the same language IDs in templates, saved drafts and execution requests.
export type Language = 'java' | 'python3';

// Each parameter maps a named input to the type the solution expects.
export interface ParamInfo {
    name: string;
    // The runner uses this label to convert the input before calling the solution.
    // Custom structures such as ListNode and TreeNode are not supported by the Java runner.
    type: string;
}

// Metadata stores signature text for each supported language.
// The runner uses separate fields for the method name, parameters and return type.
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

// Pair the named arguments with the expected return value.
export interface Testcase {
    input: Record<string, unknown>;
    output: unknown;
}

// The server loads hidden tests for Submit and leaves them out of the problem page.
export interface Problem {
    metadata: ProblemMetadata;
    templates: Record<Language, string>;
    visibleTestcases: Testcase[];
    hiddenTestcases?: Testcase[];
    editorial?: string;
}

// Monaco uses the file and position to show where compilation failed.
export interface CompilationError {
    // The file name may refer to the solution or the generated runner.
    file: string;
    // The first line of the source file is line 1.
    line: number;
    // Use column 1 if the parser cannot locate the exact column.
    column: number;
    message: string;
    severity: 'error' | 'warning';
}

// Run and Submit share a verdict format even when compilation fails before any tests run.
export interface ExecutionResult {
    status: 'AC' | 'WA' | 'CE' | 'RE' | 'TLE';
    message?: string;
    testcaseResults: TestcaseResult[];
    totalTestcases?: number;
    passedTestcases?: number;
    // Send source locations so the editor can highlight each error.
    compilationErrors?: CompilationError[];
    // Group debug text by visible case under [Testcase n] and cap the total size in bytes.
    // If the result markers are missing, use only the captured standard output as debug text.
    // Omit debug output from hidden tests.
    debugOutput?: string;
}

// A hidden failure includes only the case number, status and elapsed time.
export interface TestcaseResult {
    index: number;
    status: 'Passed' | 'Failed' | 'Error' | 'Timeout';
    input?: unknown;
    expected?: unknown;
    actual?: unknown;
    errorMessage?: string;
    executionTime?: number;
}

// Run uses either the visible examples or one input supplied by the user.
export interface RunRequest {
    problemId: string;
    code: string;
    language: Language;
    inputMode: 'visible' | 'custom';
    customInput?: string;
}

// Submit uses the tests stored on the server and records the attempt.
export interface SubmitRequest {
    problemId: string;
    code: string;
    language: Language;
}

// Use append to keep existing tests or replace to discard them.
export type HiddenTestcaseImportMode = 'append' | 'replace';
// Choose between JSON sent as text and a file path inside the project.
export type HiddenTestcaseSourceType = 'content' | 'projectPath';

// The selected source determines which field supplies the hidden tests.
export interface HiddenTestcaseImportRequest {
    sourceType: HiddenTestcaseSourceType;
    content?: string;
    projectPath?: string;
    mode: HiddenTestcaseImportMode;
}

// Report how many cases arrived and how many are now stored.
export interface HiddenTestcaseImportResponse {
    success: true;
    added: number;
    // The total includes earlier tests when the user chose append.
    totalHidden: number;
    mode: HiddenTestcaseImportMode;
}

// Editing or submitting starts an attempt, and an accepted submission marks the problem as solved.
export type ProblemStatus = 'none' | 'attempted' | 'solved';

// Summarize an accepted submission without copying its source code into progress data.
export interface SolveRecord {
    id: string;
    // Keep the original acceptance time in UTC when importing an older record.
    solvedAt: string;
    // The full attempt includes idle time and the wait for the submission result.
    durationMs?: number;
    // The browser times the entire request, including compilation, tests and network delays.
    // Older progress files may lack this measurement.
    submitDurationMs?: number;
    language: Language;
    passedTestcases: number;
    totalTestcases: number;
}

// Combine the saved drafts and problem status with a read-only summary of accepted submissions.
export interface ProblemProgress {
    status: ProblemStatus;
    // Keep separate drafts for each language so switching languages preserves the other draft.
    code: Record<string, string>;
    selectedLanguage: Language;
    solveRecords?: SolveRecord[];
    // The API records the save time in ISO format when it validates the request.
    lastUpdated: string;
}
