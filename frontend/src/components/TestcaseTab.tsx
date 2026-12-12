import { stringifyJson } from '../../../backend/src/shared/json';
import { memo, useEffect, useState, type FC } from 'react';
import { Problem, Testcase } from '../types';
import HiddenTestcaseModal from './HiddenTestcaseModal';

// The console keeps the input mode and custom text so Run can use both from either tab.
interface TestcaseTabProps {
    problem: Problem;
    inputMode: 'visible' | 'custom';
    customInput: string;
    onInputModeChange: (mode: 'visible' | 'custom') => void;
    onCustomInputChange: (value: string) => void;
}

// Skip formatting large visible cases while the user is editing custom input.
const VisibleTestcase = memo(function VisibleTestcase({ testcase }: { testcase: Testcase }) {
    return (
        <div>
            <div className="testcase-display">
                <div className="testcase-label">Input:</div>
                <div className="testcase-value">
                    {Object.entries(testcase.input).map(([key, value]) => (
                        <div key={key}>{key} = {stringifyJson(value)}</div>
                    ))}
                </div>
            </div>
            <div className="testcase-display">
                <div className="testcase-label">Expected Output:</div>
                <div className="testcase-value">{stringifyJson(testcase.output)}</div>
            </div>
        </div>
    );
});

// Let users inspect visible cases, enter custom input or import hidden cases.
const TestcaseTab: FC<TestcaseTabProps> = ({
    problem,
    inputMode,
    customInput,
    onInputModeChange,
    onCustomInputChange,
}) => {
    // Selecting a case from Custom Input returns to visible mode and previews that case.
    const [selectedTestcase, setSelectedTestcase] = useState(0);
    const [showHiddenTests, setShowHiddenTests] = useState(false);
    const selectedVisibleTestcase = problem.visibleTestcases[selectedTestcase];

    // Return to the first case if the selected one disappears.
    useEffect(() => {
        if (selectedTestcase >= problem.visibleTestcases.length) {
            setSelectedTestcase(0);
        }
    }, [problem.visibleTestcases.length, selectedTestcase]);

    return (
        <div>
            <div className="testcase-selector">
                {problem.visibleTestcases.map((_, index) => (
                    <button
                        key={index}
                        aria-pressed={inputMode === 'visible' && selectedTestcase === index}
                        className={`testcase-tab ${inputMode === 'visible' && selectedTestcase === index ? 'active' : ''}`}
                        onClick={() => {
                            setSelectedTestcase(index);
                            onInputModeChange('visible');
                        }}
                    >
                        Case {index + 1}
                    </button>
                ))}
                <div className="testcase-input-actions">
                    <button
                        aria-pressed={inputMode === 'custom'}
                        className={`testcase-tab ${inputMode === 'custom' ? 'active' : ''}`}
                        onClick={() => {
                            // Fill an empty custom input with the first example to show the expected JSON format.
                            if (!customInput && problem.visibleTestcases.length > 0) {
                                onCustomInputChange(stringifyJson(problem.visibleTestcases[0].input, 2));
                            }
                            onInputModeChange('custom');
                        }}
                    >
                        Custom Input
                    </button>
                    <button
                        type="button"
                        className="testcase-tab"
                        aria-haspopup="dialog"
                        onClick={() => setShowHiddenTests(true)}
                    >
                        Add Hidden Tests
                    </button>
                </div>
            </div>

            {inputMode === 'visible' ? (
                selectedVisibleTestcase ? (
                    <VisibleTestcase testcase={selectedVisibleTestcase} />
                ) : (
                    <div className="result-empty-state">No visible testcases available.</div>
                )
            ) : (
                <div>
                    <label htmlFor="custom-test-input" className="testcase-label custom-input-label">
                        Enter your custom input (JSON format):
                    </label>
                    <textarea
                        id="custom-test-input"
                        className="custom-input-area"
                        value={customInput}
                        onChange={(e) => onCustomInputChange(e.target.value)}
                        placeholder='{"param1": value1, "param2": value2}'
                    />
                </div>
            )}

            {showHiddenTests && (
                <HiddenTestcaseModal problem={problem} onClose={() => setShowHiddenTests(false)} />
            )}
        </div>
    );
};

export default memo(TestcaseTab);
