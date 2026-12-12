// Each runner prints this marker just before its JSON answer.
// Text outside the last complete pair of markers is debug output.
export const RESULT_SEPARATOR = '===RESULT_JSON_START===';

// Give compilation and each test case separate time limits so a stalled process cannot run forever.
export const TESTCASE_TIMEOUT_MS = 1000;
export const COMPILE_TIMEOUT_MS = 10000;
// Compilation and all test cases also share one deadline.
// Docker checks and cleanup can add time beyond the individual process limits.
export const EXECUTION_TIMEOUT_MS = 60000;

// Count standard output and error messages together when limiting each process.
// Apply the same byte limit separately to the debug text saved for the whole submission.
export const MAX_OUTPUT_LENGTH = 10 * 1024 * 1024;

// Auto mode runs locally if the initial check cannot find Docker or the requested image.
// Docker mode reports failures without switching to local execution.
// Local mode skips the shell and limits environment variables but still allows access to host files.
export const SANDBOX_MODE = process.env.JUSTCODE_SANDBOX_MODE || 'auto';
// Java and Python use separate Docker images by default.
// Both settings can point to one image if it contains the tools for both languages.
export const JAVA_SANDBOX_IMAGE = process.env.JUSTCODE_JAVA_SANDBOX_IMAGE || 'eclipse-temurin:17-jdk';
export const PYTHON_SANDBOX_IMAGE = process.env.JUSTCODE_PYTHON_SANDBOX_IMAGE || 'python:3.11-slim';
// Limit each container's memory, CPU use and number of processes.
export const DOCKER_SANDBOX_MEMORY = process.env.JUSTCODE_DOCKER_MEMORY || '256m';
export const DOCKER_SANDBOX_CPUS = process.env.JUSTCODE_DOCKER_CPUS || '1';
export const DOCKER_SANDBOX_PIDS_LIMIT = process.env.JUSTCODE_DOCKER_PIDS_LIMIT || '64';

// Protect the bundled problems from deletion through the API and UI.
export const PROTECTED_PROBLEMS = new Set(['sort-array', 'add-two-integers']);

// The runner prints this marker on the line after its JSON answer.
export const RESULT_END_SEPARATOR = '__RESULT_JSON_END__';
