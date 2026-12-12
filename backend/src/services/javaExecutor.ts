import { stringifyJson } from '../shared/json';
import { normalizeTestcases } from './numericContract';
import { promises as fs } from 'fs';
import * as path from 'path';
import { performance } from 'perf_hooks';
import { Testcase, CompilationError, ProblemMetadata } from '../types';
import { RESULT_SEPARATOR, RESULT_END_SEPARATOR, EXECUTION_TIMEOUT_MS, COMPILE_TIMEOUT_MS, JAVA_SANDBOX_IMAGE } from '../constants';
import { SandboxRunner } from './sandboxRunner';
import { cleanupWorkspace, createWorkspace, executeTestcases, ExecutionSummary, parseTestcaseOutput, TestcaseExecution } from './executionUtils';
import { JAVA_JSON_SUPPORT } from './javaJsonSupport';

// Translate the problem's type names into the Java types the runner can read and write.
const JAVA_TYPE_MAP: Record<string, string> = {
    integer: 'int',
    int: 'int',
    'integer[]': 'int[]',
    'int[]': 'int[]',
    'integer[][]': 'int[][]',
    'int[][]': 'int[][]',
    string: 'String',
    'string[]': 'String[]',
    'string[][]': 'String[][]',
    boolean: 'boolean',
    bool: 'boolean',
    'boolean[]': 'boolean[]',
    'bool[]': 'boolean[]',
    double: 'double',
    float: 'double',
    'double[]': 'double[]',
    'float[]': 'double[]',
    long: 'long',
    'long[]': 'long[]',
    char: 'char',
    'char[]': 'char[]',
    'char[][]': 'char[][]',
    'list<integer>': 'List<Integer>',
    'list<int>': 'List<Integer>',
    'list<string>': 'List<String>',
    'list<list<integer>>': 'List<List<Integer>>',
    'list<list<int>>': 'List<List<Integer>>',
    'list<list<string>>': 'List<List<String>>',
    'list<boolean>': 'List<Boolean>',
    'list<bool>': 'List<Boolean>',
};

// Compile the solution with a generated Java program that calls the requested method.
// The program reads each test case as JSON and prints the answer as JSON.
export class JavaExecutor {
    private readonly sandboxRunner = new SandboxRunner();

    // Report compiler errors separately from timeouts and failures to start the compiler.
    private async compile(workspaceDir: string, timeoutMs: number): Promise<{ success: boolean; status?: 'CE' | 'RE' | 'TLE'; judgeError?: true; error?: string; compilationErrors?: CompilationError[] }> {
        // javac writes class files beside the sources, so compilation needs a writable workspace.
        const result = await this.sandboxRunner.execute({
            command: 'javac',
            args: ['-encoding', 'UTF-8', 'Solution.java', 'Runner.java'],
            cwd: workspaceDir,
            timeoutMs,
            image: JAVA_SANDBOX_IMAGE,
            writableWorkspace: true,
        });

        if (result.exitCode !== 0) {
            const compilationErrors = this.parseJavaCompilationErrors(result.stderr);
            return {
                success: false,
                ...(result.infrastructureError && { judgeError: true as const }),
                status: result.infrastructureError ? 'RE' : result.timedOut ? 'TLE' : compilationErrors.length ? 'CE' : 'RE',
                error: result.infrastructureError || (result.timedOut ? 'Compilation time limit exceeded' : result.stderr.slice(0, 4096) || 'Compilation failed'),
                compilationErrors,
            };
        }

        return { success: true };
    }

    // Start a fresh Java process for each case so static fields cannot carry over.
    private async runTestcase(workspaceDir: string, testcase: Testcase, timeoutMs: number, returnType?: string): Promise<TestcaseExecution> {
        const startTime = performance.now();
        const result = await this.sandboxRunner.execute({
            command: 'java',
            args: ['-Dfile.encoding=UTF-8', 'Runner'],
            cwd: workspaceDir,
            timeoutMs,
            stdin: stringifyJson(testcase.input),
            image: JAVA_SANDBOX_IMAGE,
        });
        return parseTestcaseOutput(result, testcase, Math.round(performance.now() - startTime), returnType);
    }

    // Extract file names, line numbers and messages so the editor can mark compiler errors.
    private parseJavaCompilationErrors(stderr: string): CompilationError[] {
        const errors: CompilationError[] = [];
        // Match both errors and warnings from javac.
        const errorRegex = /^(.+?\.java):(\d+):\s*(error|warning):\s*(.+)$/gm;
        let match;

        while ((match = errorRegex.exec(stderr)) !== null) {
            const [, file, lineStr, severity, message] = match;
            const line = parseInt(lineStr, 10);

            errors.push({
                file: path.basename(file),
                line,
                // Mark the start of the line because this parser skips the compiler's column marker.
                column: 1,
                message: message.trim(),
                severity: severity as 'error' | 'warning',
            });
        }

        return errors;
    }

    // Check declared numeric inputs before compiling the solution once for all cases.
    // If params is missing, the default runner checks the array elements at runtime.
    async executeCode(
        userCode: string,
        testcases: Testcase[],
        showHiddenInputs = true,
        metadata?: ProblemMetadata,
        visibleTestcaseCount = testcases.length
    ): Promise<ExecutionSummary> {
        try {
            testcases = normalizeTestcases(testcases, metadata, 'java');
        } catch (error) {
            return { status: 'RE', judgeError: true, message: `Invalid testcase data: ${error instanceof Error ? error.message : String(error)}`,
                testcaseResults: [], totalTestcases: testcases.length, passedTestcases: 0 };
        }
        const deadline = performance.now() + EXECUTION_TIMEOUT_MS;
        const workspaceDir = await createWorkspace();
        try {
            let runnerCode: string;
            try {
                runnerCode = this.getRunnerTemplate(metadata);
            } catch (error) {
                return {
                    status: 'CE', judgeError: true, message: error instanceof Error ? error.message : 'Unsupported problem metadata',
                    testcaseResults: [], totalTestcases: testcases.length, passedTestcases: 0,
                };
            }
            await fs.writeFile(path.join(workspaceDir, 'Solution.java'), userCode);
            await fs.writeFile(path.join(workspaceDir, 'Runner.java'), runnerCode);
            const compiled = await this.compile(workspaceDir, Math.min(COMPILE_TIMEOUT_MS, Math.max(1, deadline - performance.now())));
            if (!compiled.success) {
                return {
                    status: compiled.status || 'CE', message: compiled.error + (compiled.compilationErrors?.some(error => error.file === 'Runner.java') ? '\nGenerated runner signature must match the solution. Metadata float/float[] means Java double/double[].' : ''),
                    testcaseResults: [], totalTestcases: testcases.length, passedTestcases: 0,
                    compilationErrors: compiled.compilationErrors || [],
                    judgeError: compiled.judgeError,
                };
            }
            return await executeTestcases(testcases, showHiddenInputs, visibleTestcaseCount, deadline,
                (testcase, timeoutMs) => this.runTestcase(workspaceDir, testcase, timeoutMs, metadata?.returnType));
        } finally {
            await cleanupWorkspace(workspaceDir);
        }
    }

    // Reject unknown types because the runner needs a matching conversion for each type.
    private mapTypeToJava(typeStr: string): string {
        const t = typeStr.toLowerCase().trim();
        const mapped = Object.prototype.hasOwnProperty.call(JAVA_TYPE_MAP, t) ? JAVA_TYPE_MAP[t] : undefined;
        if (!mapped) throw new Error(`Unsupported Java judge type: ${typeStr}`);
        return mapped;
    }

    // Generate the Java statement that reads one named input into a typed argument.
    private getParseCode(paramName: string, javaType: string, inputKey: string): string {
        switch (javaType) {
            case 'int':
                return `        int ${paramName} = checkedInt(data.get(${JSON.stringify(inputKey)}));`;
            case 'long':
                return `        long ${paramName} = checkedLong(data.get(${JSON.stringify(inputKey)}));`;
            case 'double':
                return `        double ${paramName} = ((Number) data.get(${JSON.stringify(inputKey)})).doubleValue();`;
            case 'boolean':
                return `        boolean ${paramName} = (Boolean) data.get(${JSON.stringify(inputKey)});`;
            case 'String':
                return `        String ${paramName} = (String) data.get(${JSON.stringify(inputKey)});`;
            case 'char':
                return `        char ${paramName} = ((String) data.get(${JSON.stringify(inputKey)})).charAt(0);`;
            case 'int[]':
                return `        int[] ${paramName} = toIntArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'long[]':
                return `        long[] ${paramName} = toLongArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'double[]':
                return `        double[] ${paramName} = toDoubleArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'boolean[]':
                return `        boolean[] ${paramName} = toBooleanArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'String[]':
                return `        String[] ${paramName} = toStringArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'char[]':
                return `        char[] ${paramName} = toCharArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'int[][]':
                return `        int[][] ${paramName} = toInt2DArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'char[][]':
                return `        char[][] ${paramName} = toChar2DArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'String[][]':
                return `        String[][] ${paramName} = toString2DArray((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'List<Integer>':
                return `        List<Integer> ${paramName} = toIntegerList((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'List<String>':
                return `        List<String> ${paramName} = toStringList((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'List<List<Integer>>':
                return `        List<List<Integer>> ${paramName} = toIntegerListList((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'List<List<String>>':
                return `        List<List<String>> ${paramName} = toStringListList((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            case 'List<Boolean>':
                return `        List<Boolean> ${paramName} = toBooleanList((java.util.List<?>) data.get(${JSON.stringify(inputKey)}));`;
            default:
                throw new Error(`Unsupported Java parameter type: ${javaType}`);
        }
    }

    // Build the runner from the problem's method name, parameter list and return type.
    private getRunnerTemplate(metadata?: ProblemMetadata): string {
        // Older sorting problems use sortArray(int[] nums) as the default signature.
        // Other problems need to supply their own method details.
        if (!metadata?.functionName || !metadata?.params || !metadata?.returnType) {
            console.warn('Missing problem metadata (functionName/params/returnType); using hardcoded defaults');
        }
        const functionName = metadata?.functionName || 'sortArray';
        const params = metadata?.params || [{ name: 'nums', type: 'int[]' }];
        const returnType = this.mapTypeToJava(metadata?.returnType || 'int[]');

        // Number the arguments so input names cannot clash with the runner's local variables.
        const parseLines = params.map((param, index) =>
            this.getParseCode(`arg${index}`, this.mapTypeToJava(param.type), param.name)).join('\n');
        const argsList = params.map((_, index) => `arg${index}`).join(', ');

        return String.raw`import java.util.*;
import java.nio.charset.StandardCharsets;
// Call the solution once and place its JSON answer between markers so the judge can separate it from logs.
public class Runner {
    public static void main(String[] args) {
        try {
            String inputJson = new String(System.in.readAllBytes(), StandardCharsets.UTF_8);
            Map<String, Object> data = parseJson(inputJson);
${parseLines}
            Solution solution = new Solution();
            ${returnType} result = solution.${functionName}(${argsList});
            String output = toJson(result);
            System.out.print("${RESULT_SEPARATOR}\n");
            System.out.println("{\"result\":" + output + "}");
            System.out.println("${RESULT_END_SEPARATOR}");
        } catch (Exception error) {
            error.printStackTrace();
            System.exit(1);
        }
    }

${JAVA_JSON_SUPPORT}
    // Reject fractions and numbers outside the int range instead of silently changing their value.
    static int checkedInt(Object value) {
        return ((java.math.BigDecimal) value).intValueExact();
    }
    // Convert directly from the decimal value to preserve all 64 bits of a long.
    static long checkedLong(Object value) {
        return ((java.math.BigDecimal) value).longValueExact();
    }

    // Convert parsed JSON lists to the Java array and list types accepted by Solution.
    static int[] toIntArray(java.util.List<?> list) {
        if (list == null) return null;
        int[] arr = new int[list.size()];
        for (int i = 0; i < list.size(); i++) arr[i] = checkedInt(list.get(i));
        return arr;
    }
    // Check each element before storing it in a 64-bit integer array.
    static long[] toLongArray(java.util.List<?> list) {
        if (list == null) return null;
        long[] arr = new long[list.size()];
        for (int i = 0; i < list.size(); i++) arr[i] = checkedLong(list.get(i));
        return arr;
    }
    // Convert each JSON number to the double precision used for floating point inputs.
    static double[] toDoubleArray(java.util.List<?> list) {
        if (list == null) return null;
        double[] arr = new double[list.size()];
        for (int i = 0; i < list.size(); i++) arr[i] = ((Number) list.get(i)).doubleValue();
        return arr;
    }
    // A primitive boolean array requires a true or false value at every index.
    static boolean[] toBooleanArray(java.util.List<?> list) {
        if (list == null) return null;
        boolean[] arr = new boolean[list.size()];
        for (int i = 0; i < list.size(); i++) arr[i] = (Boolean) list.get(i);
        return arr;
    }
    // Keep null entries because Java strings are references.
    static String[] toStringArray(java.util.List<?> list) {
        if (list == null) return null;
        String[] arr = new String[list.size()];
        for (int i = 0; i < list.size(); i++) arr[i] = (String) list.get(i);
        return arr;
    }
    // Take the first UTF-16 unit of each string because a Java char holds one unit.
    static char[] toCharArray(java.util.List<?> list) {
        if (list == null) return null;
        char[] arr = new char[list.size()];
        for (int i = 0; i < list.size(); i++) arr[i] = ((String) list.get(i)).charAt(0);
        return arr;
    }
    // Convert each row separately so rows can have different lengths.
    static int[][] toInt2DArray(java.util.List<?> list) {
        if (list == null) return null;
        int[][] arr = new int[list.size()][];
        for (int i = 0; i < list.size(); i++) {
            arr[i] = toIntArray((java.util.List<?>) list.get(i));
        }
        return arr;
    }
    // Apply the same single-character rule to every row of the grid.
    static char[][] toChar2DArray(java.util.List<?> list) {
        if (list == null) return null;
        char[][] arr = new char[list.size()][];
        for (int i = 0; i < list.size(); i++) {
            arr[i] = toCharArray((java.util.List<?>) list.get(i));
        }
        return arr;
    }
    // Keep empty rows and null rows distinct when building the string grid.
    static String[][] toString2DArray(java.util.List<?> list) {
        if (list == null) return null;
        String[][] arr = new String[list.size()][];
        for (int i = 0; i < list.size(); i++) {
            arr[i] = toStringArray((java.util.List<?>) list.get(i));
        }
        return arr;
    }
    // Keep null list entries and check the range of each integer.
    static List<Integer> toIntegerList(java.util.List<?> list) {
        if (list == null) return null;
        List<Integer> result = new ArrayList<>(list.size());
        for (Object o : list) result.add(o == null ? null : checkedInt(o));
        return result;
    }
    // Copy string values in input order, including null entries.
    static List<String> toStringList(java.util.List<?> list) {
        if (list == null) return null;
        List<String> result = new ArrayList<>(list.size());
        for (Object o : list) result.add((String) o);
        return result;
    }
    // A list of Boolean objects can hold null as well as true and false.
    static List<Boolean> toBooleanList(java.util.List<?> list) {
        if (list == null) return null;
        List<Boolean> result = new ArrayList<>(list.size());
        for (Object o : list) result.add((Boolean) o);
        return result;
    }
    // Check each inner list with the same rules as a single list of integers.
    static List<List<Integer>> toIntegerListList(java.util.List<?> list) {
        if (list == null) return null;
        List<List<Integer>> result = new ArrayList<>(list.size());
        for (Object o : list) result.add(toIntegerList((java.util.List<?>) o));
        return result;
    }
    // Build each inner list separately to preserve the original grouping of strings.
    static List<List<String>> toStringListList(java.util.List<?> list) {
        if (list == null) return null;
        List<List<String>> result = new ArrayList<>(list.size());
        for (Object o : list) result.add(toStringList((java.util.List<?>) o));
        return result;
    }
    
}`;
    }
}
