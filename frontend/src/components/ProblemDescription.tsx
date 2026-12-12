import { stringifyJson } from '../../../backend/src/shared/json';
import React, { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CopyButton } from './CopyButton';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkCodeGroup from '../plugins/remarkCodeGroup';
import { Problem, SolveRecord } from '../types';
import SolveStatsPanel from './SolveStatsPanel';

// Keep the current attempt's start time separate from the history of accepted solutions.
interface ProblemDescriptionProps {
    problem: Problem;
    solveRecords: SolveRecord[];
    attemptStartedAt: number;
}

const LANG_LABELS: Record<string, string> = {
    java: 'Java',
    python: 'Python3',
    py: 'Python3',
    javascript: 'JavaScript',
    js: 'JavaScript',
    typescript: 'TypeScript',
    ts: 'TypeScript',
    cpp: 'C++',
    c: 'C',
};

const DESCRIPTION_REMARK_PLUGINS = [remarkGfm];
// Group code samples by language only in the editorial.
const EDITORIAL_REMARK_PLUGINS = [remarkGfm, remarkCodeGroup];

// Collect text from nested Markdown elements so copying a code block preserves its contents.
const extractText = (node: React.ReactNode): string => {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(extractText).join('');
    if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
        return extractText(node.props.children);
    }
    return '';
};

// Show and copy only the example for the active language.
function CodeGroupBlock({ languages }: { languages: string }) {
    // The Markdown plugin supplies language labels and code together as JSON.
    const items = useMemo(
        () => JSON.parse(languages) as { lang: string; value: string }[],
        [languages]
    );
    const [active, setActive] = useState(0);
    const activeIndex = Math.min(active, items.length - 1);
    const activeItem = items[activeIndex];
    if (!activeItem) return null;

    return (
        <div className="code-group">
            <div className="code-group-tabs">
                {items.map((item, idx) => (
                    <button
                        key={item.lang}
                        className={`code-group-tab ${idx === activeIndex ? 'active' : ''}`}
                        aria-pressed={idx === activeIndex}
                        onClick={() => setActive(idx)}
                    >
                        {LANG_LABELS[item.lang] ?? item.lang}
                    </button>
                ))}
            </div>
            <div className="code-block-wrapper">
                <CopyButton getText={() => activeItem.value} />
                <pre className="code-group-pre">
                    <code>{activeItem.value}</code>
                </pre>
            </div>
        </div>
    );
}

// Add a Copy button to both standalone code blocks and groups of language tabs.
const markdownComponents: Components & {
    'code-group': React.FC<ExtraProps & { languages?: string }>;
} = {
    'code-group': ({ languages, node }) => {
        // Read the plugin data from the component props or the original Markdown node.
        const serialized = languages ?? node?.properties?.languages;
        return typeof serialized === 'string' ? <CodeGroupBlock languages={serialized} /> : null;
    },
    // Keep individual samples copyable even if they have no language label.
    pre: ({ node: _node, children, ...props }) => (
        <div className="code-block-wrapper">
            <CopyButton getText={() => extractText(children)} />
            <pre {...props}>{children}</pre>
        </div>
    ),
};

// Wrap example values in code blocks so Markdown leaves punctuation intact.
const formatExampleBlock = (problem: Problem): string => {
    return problem.metadata.examples.map((example, index) => {
        const explanation = example.explanation ? `\nExplanation:\n${example.explanation}\n` : '';
        return [
            `### Example ${index + 1}`,
            'Input:',
            '```text',
            example.input,
            '```',
            'Output:',
            '```text',
            example.output,
            '```',
            explanation.trimEnd(),
        ].filter(Boolean).join('\n');
    }).join('\n\n');
};

// Use the first visible case to show the expected input names and output format.
const buildHiddenTestcaseSample = (problem: Problem) => {
    const firstVisibleTestcase = problem.visibleTestcases[0];
    if (firstVisibleTestcase) {
        return [
            {
                input: firstVisibleTestcase.input,
                output: firstVisibleTestcase.output,
            },
        ];
    }

    // If no example is available, build placeholders from the problem's parameter types.
    const input = Object.fromEntries(
        (problem.metadata.params ?? []).map((param) => [param.name, `value matching ${param.type}`])
    );
    return [
        {
            input,
            output: 'expected output',
        },
    ];
};

// Include the problem details and a JSON sample that explains how to format hidden cases.
const buildDescriptionDownload = (problem: Problem): string => {
    const params = problem.metadata.params && problem.metadata.params.length > 0
        ? problem.metadata.params.map((param) => `- \`${param.name}\`: \`${param.type}\``).join('\n')
        : '- No parameter metadata available.';
    const constraints = problem.metadata.constraints.length > 0
        ? problem.metadata.constraints.map((constraint) => `- ${constraint}`).join('\n')
        : '- No constraints provided.';
    const sampleJson = stringifyJson(buildHiddenTestcaseSample(problem), 2);

    return [
        `# ${problem.metadata.title}`,
        '',
        '## Task',
        'Generate hidden testcases for this JustCode problem. Return only valid JSON using the exact format below.',
        '',
        '## Description',
        problem.metadata.description,
        '',
        '## Function',
        `- Name: \`${problem.metadata.functionName ?? 'unknown'}\``,
        `- Return Type: \`${problem.metadata.returnType ?? 'unknown'}\``,
        '',
        '## Params',
        params,
        '',
        '## Examples',
        formatExampleBlock(problem) || 'No examples provided.',
        '',
        '## Constraints',
        constraints,
        '',
        '## Required Hidden Testcase JSON Format',
        'Return a JSON array. Each item must include `input` and `output`. The `input` keys must exactly match the Params above.',
        '',
        '```json',
        sampleJson,
        '```',
        '',
        'Do not include Markdown, explanation, comments, trailing commas, or any text outside the JSON array.',
    ].join('\n');
};

// Download the Markdown directly from the browser without sending it to the server.
const downloadTextFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Let the browser start the download before releasing its object URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Keep the problem title, actions and solve history visible above both content tabs.
const ProblemDescription: React.FC<ProblemDescriptionProps> = ({ problem, solveRecords, attemptStartedAt }) => {
    const [activeTab, setActiveTab] = useState<'description' | 'editorial'>('description');

    // Use the problem ID to name the download and replace unsupported characters with hyphens.
    const handleDownloadDescription = () => {
        const safeId = problem.metadata.id.replace(/[^a-z0-9-_]+/gi, '-');
        downloadTextFile(`${safeId}-description.md`, buildDescriptionDownload(problem));
    };

    return (
        <>
            <div className="problem-header">
                <div className="problem-title-row">
                    <h1 className="problem-title-text">{problem.metadata.title}</h1>
                    <button
                        type="button"
                        className="problem-icon-action"
                        aria-label="Download Description"
                        title="Download Description"
                        onClick={handleDownloadDescription}
                    >
                        <svg aria-hidden="true" viewBox="0 0 24 24">
                            <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
                        </svg>
                    </button>
                    <Link
                        className="problem-icon-action"
                        to={`/activity?problemId=${encodeURIComponent(problem.metadata.id)}`}
                        aria-label="Submission history"
                        title="Submission history"
                    >
                        <svg aria-hidden="true" viewBox="0 0 24 24">
                            <path d="M3 4v5h5M3.7 9a8.5 8.5 0 1 1-.2 6M12 7v5l3.5 2" />
                        </svg>
                    </Link>
                </div>
                <span className={`difficulty-badge difficulty-${problem.metadata.difficulty.toLowerCase()}`}>
                    {problem.metadata.difficulty}
                </span>
                {problem.metadata.tags.length > 0 && (
                    <details className="problem-topic-disclosure" key={problem.metadata.id}>
                        <summary>Tags</summary>
                        <ul className="problem-topic-list" aria-label="Problem tags">
                            {problem.metadata.tags.map((tag, index) => (
                                <li key={index} className="tag">{tag}</li>
                            ))}
                        </ul>
                    </details>
                )}
            </div>

            <SolveStatsPanel records={solveRecords} attemptStartedAt={attemptStartedAt} />

            <div className="tabs" data-active-tab={activeTab}>
                <button
                    className={`tab ${activeTab === 'description' ? 'active' : ''}`}
                    aria-pressed={activeTab === 'description'}
                    onClick={() => setActiveTab('description')}
                >
                    Description
                </button>
                <button
                    className={`tab ${activeTab === 'editorial' ? 'active' : ''}`}
                    aria-pressed={activeTab === 'editorial'}
                    onClick={() => setActiveTab('editorial')}
                >
                    Editorial
                </button>
            </div>

            <div className="problem-content">
                {activeTab === 'description' ? (
                    <div className="problem-description">
                        <ReactMarkdown remarkPlugins={DESCRIPTION_REMARK_PLUGINS}>{problem.metadata.description}</ReactMarkdown>

                        <h3>Examples</h3>
                        {problem.metadata.examples.map((example, index) => (
                            <div key={index} className="example-container">
                                <p><strong>Example {index + 1}:</strong></p>
                                {/* Render input and output as plain text so Markdown cannot change the example. */}
                                <div className="example-io">
                                    <div className="example-section">
                                        <strong>Input:</strong>
                                        <div className="example-content">
                                            {example.input}
                                        </div>
                                    </div>
                                    <div className="example-section">
                                        <strong>Output:</strong>
                                        <div className="example-content">
                                            {example.output}
                                        </div>
                                    </div>
                                </div>
                                {example.explanation && (
                                    <div className="example-explanation">
                                        <strong>Explanation:</strong>
                                        <ReactMarkdown remarkPlugins={DESCRIPTION_REMARK_PLUGINS}>{example.explanation}</ReactMarkdown>
                                    </div>
                                )}
                            </div>
                        ))}

                        <h3>Constraints</h3>
                        <ul>
                            {problem.metadata.constraints.map((constraint, index) => (
                                <li key={index}><code>{constraint}</code></li>
                            ))}
                        </ul>
                    </div>
                ) : (
                    <div className="problem-description">
                        {problem.editorial ? (
                            <ReactMarkdown
                                remarkPlugins={EDITORIAL_REMARK_PLUGINS}
                                components={markdownComponents}
                            >
                                {problem.editorial}
                            </ReactMarkdown>
                        ) : (
                            <p className="editorial-placeholder">
                                Editorial coming soon...
                            </p>
                        )}
                    </div>
                )}
            </div>
        </>
    );
};

// Skip rendering the description again when only the editor text changes.
export default React.memo(ProblemDescription);
