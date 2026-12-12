import { JavaExecutor } from './javaExecutor';
import { PythonExecutor } from './pythonExecutor';
import { ExecutionSummary } from './executionUtils';
import { Language, Testcase, ProblemMetadata } from '../types';

// Both language runners use the same result format so the API can handle them alike.
export interface CodeExecutor {
    // List visible cases first and pass their count in visibleTestcaseCount.
    // Set showHiddenInputs to false on Submit to hide inputs and answers for hidden tests.
    executeCode(
        userCode: string,
        testcases: Testcase[],
        showHiddenInputs: boolean,
        metadata?: ProblemMetadata,
        visibleTestcaseCount?: number
    ): Promise<ExecutionSummary>;
}

// Share one executor per language across requests.
export class CodeExecutorFactory {
    private static readonly javaExecutor = new JavaExecutor();
    private static readonly pythonExecutor = new PythonExecutor();

    // The route must check which languages the problem supports before asking for a runner.
    static getExecutor(language: Language): CodeExecutor {
        switch (language) {
            case 'java':
                return CodeExecutorFactory.javaExecutor;
            case 'python3':
                return CodeExecutorFactory.pythonExecutor;
            default:
                throw new Error(`Unsupported language: ${language}`);
        }
    }
}
