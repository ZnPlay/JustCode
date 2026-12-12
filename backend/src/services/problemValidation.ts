import { normalizeTestcases } from './numericContract';
import { ProblemMetadata, Testcase } from '../types';

// Exclude arrays and null because JavaScript also reports them as objects.
export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// Problem IDs double as directory names, so reject path separators, dots and uppercase letters.
export const isProblemId = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,199}$/.test(value);

// Allow empty tags and constraints as long as every supplied item is text.
const isStringArray = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');

// Allow only simple names because the runner inserts them directly into generated code.
export const isIdentifier = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);

// Check that the problem matches its directory and provides a signature for each supported language.
export function validateMetadata(value: unknown, problemId: string): ProblemMetadata {
    if (!isRecord(value) || value.id !== problemId || typeof value.title !== 'string' || !value.title.trim() ||
        typeof value.difficulty !== 'string' || !['Easy', 'Medium', 'Hard'].includes(value.difficulty) ||
        typeof value.description !== 'string' || !isStringArray(value.tags) || !isStringArray(value.constraints) ||
        !Array.isArray(value.examples) || !value.examples.every((example) => isRecord(example) &&
            typeof example.input === 'string' && typeof example.output === 'string' &&
            (example.explanation === undefined || typeof example.explanation === 'string')) ||
        !Array.isArray(value.supportedLanguages) || value.supportedLanguages.length === 0 ||
        !value.supportedLanguages.every((language) => language === 'java' || language === 'python3') ||
        new Set(value.supportedLanguages).size !== value.supportedLanguages.length ||
        !isRecord(value.functionSignatures) ||
        !value.supportedLanguages.every((language) => typeof (value.functionSignatures as Record<string, unknown>)[language] === 'string')) {
        throw new Error(`Invalid metadata for problem: ${problemId}`);
    }
    // Older problems may omit function details, but any supplied parameter names must be unique.
    if ((value.functionName !== undefined && !isIdentifier(value.functionName)) ||
        (value.returnType !== undefined && (typeof value.returnType !== 'string' || !value.returnType.trim())) ||
        (value.params !== undefined && (!Array.isArray(value.params) ||
            !value.params.every((param) => isRecord(param) && isIdentifier(param.name) &&
                typeof param.type === 'string' && Boolean(param.type.trim())) ||
            new Set(value.params.map((param) => param.name)).size !== value.params.length))) {
        throw new Error(`Invalid function metadata for problem: ${problemId}`);
    }
    return value as unknown as ProblemMetadata;
}

// Match input keys to the declared parameters and check numeric inputs when types are available.
// A null output passes without a return type check.
// The user still needs to check the expected answers and the limits in the problem statement.
export function validateTestcases(value: unknown, metadata?: ProblemMetadata, allowEmpty = true): Testcase[] {
    if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
        throw new Error(`Testcases must be ${allowEmpty ? 'a' : 'a non-empty'} JSON array`);
    }
    const names = metadata?.params?.map((param) => param.name);
    const nameSet = names && new Set(names);
    value.forEach((item, index) => {
        if (!isRecord(item) || !isRecord(item.input) || !Object.prototype.hasOwnProperty.call(item, 'output')) {
            throw new Error(`Testcase ${index + 1} must include an input object and an output field`);
        }
        if (names && nameSet) {
            const keys = Object.keys(item.input);
            if (keys.length !== names.length || !keys.every(name => nameSet.has(name))) {
                throw new Error(`Testcase ${index + 1} input keys must exactly match params: ${names.join(', ')}`);
            }
        }
    });
    return normalizeTestcases(value as Testcase[], metadata);
}
