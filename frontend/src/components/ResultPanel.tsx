import { stringifyJson } from '../../../backend/src/shared/json';
import { useMemo, type FC } from 'react';
import { ExecutionResult } from '../types';

// The execution flag distinguishes a pending request from an empty console.
interface ResultPanelProps {
    executing: boolean;
    result: ExecutionResult | null;
}

const DEBUG_SECTION_SPLIT_REGEX = /\n\n(?=\[Testcase \d+\])/;
const DEBUG_SECTION_HEADER_REGEX = /^\[Testcase (\d+)\]/;
// Give every verdict a label that both the console and submission history can display.
// Keep these status codes in sync with the backend.
export const STATUS_LABELS: Record<ExecutionResult['status'], string> = {
    AC: 'Accepted',
    WA: 'Wrong Answer',
    CE: 'Compile Error',
    RE: 'Runtime Error',
    TLE: 'Time Limit Exceeded',
};

// Show each named parameter on its own line so readers can compare inputs.
const formatInputValue = (value: unknown): string => {
    if (typeof value === 'object' && value !== null) {
        return Object.entries(value as Record<string, unknown>)
            .map(([key, entryValue]) => `${key} = ${stringifyJson(entryValue)}`)
            .join('\n');
    }
    return stringifyJson(value) ?? String(value);
};

// Use the shared JSON writer so large integers keep every digit.
const formatJsonValue = (value: unknown): string => stringifyJson(value) ?? String(value);

// Show the overall verdict alongside any compiler errors and individual test results.
const ResultPanel: FC<ResultPanelProps> = ({ executing, result }) => {
    const filteredDebugOutput = useMemo(() => {
        // Show debug output only for visible cases that failed, timed out or raised an error.
        if (!result || result.status === 'AC' || !result.debugOutput || !result.testcaseResults) {
            return null;
        }

        const failingIndices = new Set<number>();
        for (const tc of result.testcaseResults) {
            if (tc.status !== 'Passed') {
                failingIndices.add(tc.index);
            }
        }

        if (failingIndices.size === 0) return null;

        // Split at blank lines before [Testcase n] so each log stays with its case number.
        const filteredDebug = result.debugOutput
            .split(DEBUG_SECTION_SPLIT_REGEX)
            .filter(section => {
                const match = section.match(DEBUG_SECTION_HEADER_REGEX);
                if (!match) return false;
                const index = parseInt(match[1], 10);
                return failingIndices.has(index);
            })
            .join('\n\n');

        return filteredDebug.trim() ? filteredDebug : null;
    }, [result]);
    const formattedTestcaseResults = useMemo(() => {
        // Reuse formatted values while the panel stays mounted and the result object stays the same.
        return result?.testcaseResults.map((testResult) => ({
            testResult,
            input: testResult.input !== undefined ? formatInputValue(testResult.input) : undefined,
            expected: testResult.expected !== undefined ? formatJsonValue(testResult.expected) : undefined,
            actual: testResult.actual !== undefined ? formatJsonValue(testResult.actual) : undefined,
        })) ?? [];
    }, [result]);

    if (executing) {
        return (
            <div className="loading">
                <div className="spinner"></div>
                <span>Executing code...</span>
            </div>
        );
    }

    if (!result) {
        return (
            <div className="result-empty-state">
                Click "Run" or "Submit" to see results
            </div>
        );
    }

    const statusClass = result.status.toLowerCase();

    return (
        <div className="result-panel">
            <div className={`result-summary ${statusClass}`}>
                <div className={`result-title ${statusClass}`}>
                    {STATUS_LABELS[result.status]}
                </div>
                <div className="result-message">
                    {result.message}
                </div>
                {result.totalTestcases > 0 && (
                    <div className="result-message result-message-spaced">
                        Passed: {result.passedTestcases} / {result.totalTestcases}
                    </div>
                )}
            </div>

            {result.compilationErrors && result.compilationErrors.length > 0 && (
                <ul className="compilation-diagnostics" aria-label="Compilation diagnostics">
                    {result.compilationErrors.map((error, index) => (
                        <li key={index}>
                            <code>{error.file}:{error.line}:{error.column}</code>: {error.message}
                        </li>
                    ))}
                </ul>
            )}

            {filteredDebugOutput && (
                <div className="debug-output-section">
                    <div className="debug-output-header">
                        <span>Console Output</span>
                    </div>
                    <pre className="debug-output-content">{filteredDebugOutput}</pre>
                </div>
            )}

            {formattedTestcaseResults.length > 0 && (
                <div className="testcase-results">
                    {formattedTestcaseResults.map(({ testResult, input, expected, actual }) => (
                        <div key={testResult.index} className="testcase-result">
                            <div className="testcase-result-header">
                                <span className="testcase-index">Testcase {testResult.index}</span>
                                <span className={`testcase-status ${testResult.status.toLowerCase()}`}>
                                    {testResult.status}
                                </span>
                            </div>
                            <div className="testcase-result-details">
                                {input !== undefined && (
                                    <div className="testcase-result-row">
                                        <strong>Input:</strong>
                                        <pre className="testcase-result-value">{input}</pre>
                                    </div>
                                )}
                                {expected !== undefined && (
                                    <div className="testcase-result-row">
                                        <strong>Expected:</strong>
                                        <pre className="testcase-result-value">{expected}</pre>
                                    </div>
                                )}
                                {actual !== undefined && (
                                    <div className="testcase-result-row">
                                        <strong>Actual:</strong>
                                        <pre className="testcase-result-value">{actual}</pre>
                                    </div>
                                )}
                                {testResult.executionTime !== undefined && (
                                    <div>
                                        <strong>Time:</strong> {testResult.executionTime}ms
                                    </div>
                                )}
                                {testResult.errorMessage && (
                                    <div className="error-message result-message-spaced">
                                        {testResult.errorMessage}
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ResultPanel;
