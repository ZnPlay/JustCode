import { useEffect, useState, useRef, useCallback, lazy, Suspense, type FC } from 'react';
import { Link, useParams } from 'react-router-dom';
import { canRetrySubmission, getApiErrorMessage, problemsApi } from '../services/apiClient';
import { Problem, ExecutionResult, Language, ProblemProgress, SolveRecord } from '../types';
import ConsolePanel from '../components/ConsolePanel';
import ResizableSplitPane from '../components/ResizableSplitPane';

// Load Monaco only when the workspace needs an editor.
const CodeEditor = lazy(() => import('../components/CodeEditor'));

// Manage one problem's drafts, running request and solve history together.
const ProblemWorkspace: FC<{ id: string }> = ({ id }) => {
    const [problem, setProblem] = useState<Problem | null>(null);
    const [description, setDescription] = useState<typeof import('../components/ProblemDescription') | 'failed'>();
    const [code, setCode] = useState('');
    const [selectedLanguage, setSelectedLanguage] = useState<Language>('java');
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [loadRevision, setLoadRevision] = useState(0);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [reloading, setReloading] = useState(false);
    const [unsavedProblem, setUnsavedProblem] = useState<string>();
    const [retrySubmission, setRetrySubmission] = useState<string | null>(null);
    const [historyNotice, setHistoryNotice] = useState<string | null>(null);
    const [executionKind, setExecutionKind] = useState<'run' | 'submit' | null>(null);
    const [executionResult, setExecutionResult] = useState<ExecutionResult | null>(null);
    const [activeTab, setActiveTab] = useState<'testcase' | 'result'>('testcase');
    const [solveRecords, setSolveRecords] = useState<SolveRecord[]>([]);
    const [attemptStartedAt, setAttemptStartedAt] = useState(() => Date.now());
    const attemptStartedAtRef = useRef(attemptStartedAt);
    const mountedRef = useRef(false);
    const progressRef = useRef<ProblemProgress | null>(null);
    // Track the newest edit, the last successful save and the pending save separately.
    // Only a successful response confirms that a draft was saved.
    const revisionRef = useRef(0);
    const savedRevisionRef = useRef(0);
    const pendingSaveRef = useRef<{ revision: number; promise: Promise<void> } | null>(null);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const executionRef = useRef<AbortController | null>(null);

    // Save pending edits now and reuse any request already saving the same revision.
    const flushProgress = useCallback(() => {
        if (saveTimerRef.current !== null) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        const snapshot = progressRef.current;
        const revision = revisionRef.current;
        if (!snapshot || revision <= savedRevisionRef.current) return;
        if (pendingSaveRef.current?.revision === revision) return pendingSaveRef.current.promise;

        if (mountedRef.current) setSaveError(null);
        const promise = problemsApi.saveProgress(id, snapshot).then(() => {
            savedRevisionRef.current = Math.max(savedRevisionRef.current, revision);
        }, error => {
            if (mountedRef.current && revision === pendingSaveRef.current?.revision) {
                setSaveError(getApiErrorMessage(error, 'Unable to save your changes. Please retry.'));
            }
        }).finally(() => {
            if (pendingSaveRef.current?.revision === revision) pendingSaveRef.current = null;
        });
        pendingSaveRef.current = { revision, promise };
        return promise;
    }, [id]);

    // Reload only after saving drafts from every problem opened in this tab.
    const reloadAfterSaving = async () => {
        setReloading(true);
        setUnsavedProblem(undefined);
        while (mountedRef.current) {
            const revision = revisionRef.current;
            await flushProgress();
            if (!mountedRef.current || savedRevisionRef.current < revision) break;
            const unsaved = await problemsApi.waitForSaves();
            if (!mountedRef.current) return;
            // Check again if the user typed while another problem was saving.
            if (revision !== revisionRef.current) continue;
            if (unsaved) setUnsavedProblem(unsaved);
            else window.location.reload();
            break;
        }
        if (mountedRef.current) setReloading(false);
    };

    // Update the draft immediately so switching languages or resetting uses the latest code.
    // While the user types, wait one second after the last edit before saving.
    const updateProgress = (updates: Partial<ProblemProgress>, immediate = false) => {
        if (!progressRef.current) return;
        const next = { ...progressRef.current, ...updates };
        progressRef.current = next;
        revisionRef.current += 1;
        if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
        if (immediate) {
            void flushProgress();
        } else {
            saveTimerRef.current = setTimeout(() => void flushProgress(), 1000);
        }
    };

    useEffect(() => {
        mountedRef.current = true;
        // Warn the user that closing the page can interrupt the final save.
        const warnUnsavedChanges = (event: BeforeUnloadEvent) => {
            if (revisionRef.current > savedRevisionRef.current) {
                void flushProgress();
                event.preventDefault();
                event.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', warnUnsavedChanges);
        return () => {
            mountedRef.current = false;
            executionRef.current?.abort();
            window.removeEventListener('beforeunload', warnUnsavedChanges);
            // Save pending edits when leaving a problem, even if the timer has not fired.
            void flushProgress();
        };
    }, [flushProgress]);

    // Load the Markdown renderer separately so a failed download cannot block editing or saving.
    useEffect(() => {
        let active = true;
        void import('../components/ProblemDescription').then(
            module => { if (active) setDescription(module); },
            () => { if (active) setDescription('failed'); },
        );
        return () => { active = false; };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setLoadError(null);
        // Load the problem and its progress together to restore a supported language and the matching draft.
        const load = async () => {
            try {
                const [data, progress] = await Promise.all([
                    problemsApi.getProblem(id, controller.signal),
                    problemsApi.getProgress(id, controller.signal),
                ]);
                if (controller.signal.aborted) return;
                const language = progress && data.metadata.supportedLanguages.includes(progress.selectedLanguage)
                    ? progress.selectedLanguage
                    : data.metadata.supportedLanguages[0] ?? 'java';
                const normalized: ProblemProgress = {
                    status: progress?.status ?? 'none',
                    code: progress?.code ?? {},
                    selectedLanguage: language,
                    solveRecords: progress?.solveRecords ?? [],
                    lastUpdated: progress?.lastUpdated ?? '',
                };
                progressRef.current = normalized;
                // Retry any draft that failed to save on a previous visit.
                if (problemsApi.hasUnsavedProgress(id)) {
                    revisionRef.current += 1;
                    void flushProgress();
                }
                setSolveRecords(normalized.solveRecords ?? []);
                setProblem(data);
                setSelectedLanguage(language);
                setCode(normalized.code[language] ?? data.templates[language]);
                const startedAt = Date.now();
                attemptStartedAtRef.current = startedAt;
                setAttemptStartedAt(startedAt);
            } catch (error) {
                if (!controller.signal.aborted) {
                    setLoadError(getApiErrorMessage(error, 'Failed to load problem.'));
                }
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        };
        void load();
        return () => controller.abort();
    }, [id, loadRevision, flushProgress]);

    // Editing clears outdated results and retries while preserving any earlier solve.
    const handleCodeChange = (value: string) => {
        if (!progressRef.current) return;
        setRetrySubmission(null);
        setCode(value);
        setExecutionResult(null);
        updateProgress({
            code: { ...progressRef.current.code, [selectedLanguage]: value },
            status: progressRef.current.status === 'solved' ? 'solved' : 'attempted',
        });
    };

    // Keep the current code before restoring the other language's draft or starter template.
    const handleLanguageChange = (language: Language) => {
        if (!problem || !progressRef.current || language === selectedLanguage) return;
        const codeMap = { ...progressRef.current.code, [selectedLanguage]: code };
        const nextCode = codeMap[language] ?? problem.templates[language];
        codeMap[language] = nextCode;
        setRetrySubmission(null);
        setSelectedLanguage(language);
        setCode(nextCode);
        setExecutionResult(null);
        updateProgress({ code: codeMap, selectedLanguage: language }, true);
    };

    // Run or submit a copy of the current code so editing can continue while it executes.
    const execute = async (submit: boolean, inputMode: 'visible' | 'custom' = 'visible', customInput?: string, retryId?: string) => {
        // Block duplicate clicks immediately, even before React disables the buttons.
        if (executionRef.current) return;
        const controller = new AbortController();
        executionRef.current = controller;
        const submittedCode = code;
        const submittedLanguage = selectedLanguage;
        // A retry reuses the original ID so the server can recognize the same submission.
        const submissionId = submit ? retryId ?? crypto.randomUUID() : null;
        const submitStartedAt = Date.now();
        const startedAt = attemptStartedAtRef.current;
        // Check both language and code before showing a result or offering a retry.
        const ownsCurrentBuffer = () => {
            const current = progressRef.current;
            return !controller.signal.aborted && current?.selectedLanguage === submittedLanguage
                && (current.code[submittedLanguage] ?? problem?.templates[submittedLanguage]) === submittedCode;
        };
        setRetrySubmission(null);
        setHistoryNotice(null);
        setExecutionKind(submit ? 'submit' : 'run');
        setExecutionResult(null);
        setActiveTab('result');
        void flushProgress();
        try {
            const result = submissionId
                ? await problemsApi.submitCode(id, submittedCode, submittedLanguage, submissionId, controller.signal)
                : await problemsApi.runCode(id, submittedCode, submittedLanguage, inputMode, customInput, controller.signal);
            if (controller.signal.aborted) return;

            // Only show compiler messages for the code that produced them.
            if (ownsCurrentBuffer()) {
                setExecutionResult(result);
            }

            if (submissionId) {
                const completedAt = Date.now();
                const accepted = result.status === 'AC';
                if (accepted) {
                    attemptStartedAtRef.current = completedAt;
                    setAttemptStartedAt(completedAt);
                }
                // Skip timing a retry because it cannot measure how long the original request took.
                if (!retryId) {
                    try {
                        await problemsApi.saveTiming(submissionId, Math.max(1, completedAt - submitStartedAt),
                            accepted ? Math.max(1000, completedAt - startedAt) : undefined);
                    } catch {
                        if (!controller.signal.aborted) setHistoryNotice('Submission saved. Browser timing could not be saved.');
                    }
                }
                // Refresh the solve history from the database without overwriting newer edits.
                if (accepted && !controller.signal.aborted) {
                    try {
                        const saved = await problemsApi.savedProgress(id, controller.signal);
                        if (!controller.signal.aborted && saved && progressRef.current) {
                            const next = { ...progressRef.current, status: saved.status, solveRecords: saved.solveRecords };
                            progressRef.current = next;
                            setSolveRecords(next.solveRecords ?? []);
                        }
                    } catch {
                        if (!controller.signal.aborted) setHistoryNotice('Submission saved. Reopen the problem to refresh its statistics.');
                    }
                }
            }
        } catch (error) {
            if (ownsCurrentBuffer()) {
                if (submissionId && canRetrySubmission(error)) setRetrySubmission(submissionId);
                setExecutionResult({
                    status: 'RE',
                    message: getApiErrorMessage(error, `Failed to ${submit ? 'submit' : 'run'} code. Please try again.`),
                    testcaseResults: [],
                    totalTestcases: 0,
                    passedTestcases: 0,
                });
            }
        } finally {
            if (executionRef.current === controller) executionRef.current = null;
            if (!controller.signal.aborted) setExecutionKind(null);
        }
    };

    // Restore and save the starter template for just the selected language.
    const handleReset = () => {
        if (!problem) return;
        handleCodeChange(problem.templates[selectedLanguage]);
        void flushProgress();
    };

    if (loading) {
        return <div className="loading"><div className="spinner" /><span>Loading problem...</span></div>;
    }
    if (loadError || !problem) {
        return <div className="error-message" role="alert">
            {loadError ?? 'Problem not found'}
            <button type="button" onClick={() => setLoadRevision(value => value + 1)}>Retry</button>
        </div>;
    }

    // Offer a full reload because the browser may remember a failed module download.
    const descriptionPane = () => {
        if (description === 'failed') {
            return <div className="error-message" role="alert">
                Could not load the problem description.
                <button type="button" disabled={reloading} onClick={reloadAfterSaving}>
                    {reloading ? 'Saving changes...' : 'Reload page'}
                </button>
                {unsavedProblem && <p>
                    Another draft could not be saved.{' '}
                    <Link to={`/problems/${encodeURIComponent(unsavedProblem)}`}>Reopen {unsavedProblem} to retry</Link>
                </p>}
            </div>;
        }
        if (!description) return <div className="loading">Loading description...</div>;
        const ProblemDescription = description.default;
        return <ProblemDescription problem={problem} solveRecords={solveRecords} attemptStartedAt={attemptStartedAt} />;
    };

    return (
        <div className="problem-workspace">
            <p className="workspace-width-notice">This workspace is designed for desktop windows at least 1200 px wide. Scroll horizontally to reach both panels in a smaller or zoomed window.</p>
            <div className="problem-detail-container" role="region" aria-label="Problem and code workspace" tabIndex={0}>
            <ResizableSplitPane
                direction="horizontal"
                minPrimarySizePx={450}
                minSecondarySizePx={450}
                left={descriptionPane()}
                right={
                    <ResizableSplitPane
                        direction="vertical"
                        defaultTopHeight={65}
                        top={
                            <div className="code-editor-section">
                                {retrySubmission && <button type="button" className="problem-header-action-btn"
                                    onClick={() => void execute(true, 'visible', undefined, retrySubmission)}>Retry submission</button>}
                                {historyNotice && <p role="status">{historyNotice}</p>}
                                {saveError && (
                                    <div className="error-message" role="alert">
                                        Changes have not been saved: {saveError}
                                        <button type="button" onClick={() => void flushProgress()}>Retry save</button>
                                    </div>
                                )}
                                <Suspense fallback={<div className="loading">Loading editor...</div>}>
                                    <CodeEditor
                                        problemId={id}
                                        code={code}
                                        onChange={handleCodeChange}
                                        onReset={handleReset}
                                        compilationErrors={executionResult?.compilationErrors}
                                        selectedLanguage={selectedLanguage}
                                        supportedLanguages={problem.metadata.supportedLanguages}
                                        onLanguageChange={handleLanguageChange}
                                    />
                                </Suspense>
                            </div>
                        }
                        bottom={
                            <ConsolePanel
                                problem={problem}
                                activeTab={activeTab}
                                onTabChange={setActiveTab}
                                executionKind={executionKind}
                                executionResult={executionResult}
                                onRun={(mode, input) => void execute(false, mode, input)}
                                onSubmit={() => void execute(true)}
                            />
                        }
                    />
                }
            />
            </div>
        </div>
    );
};

// Read the problem ID from the route and open its workspace.
const ProblemDetail: FC = () => {
    const { id } = useParams<{ id: string }>();
    // A new key gives each problem a fresh editor, timer and request state.
    return id ? <ProblemWorkspace key={id} id={id} /> : <div>Problem not found</div>;
};

export default ProblemDetail;
