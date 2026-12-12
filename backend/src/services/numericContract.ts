import { isLosslessNumber } from '../shared/json';
import { Language, ProblemMetadata, Testcase } from '../types';

// Identify results that are too large for a finite double so the judge can explain the error.
export class FloatingPointRangeError extends Error {}

// The problem format uses three names for whole numbers.
function isIntegerType(type: string): boolean {
    return type === 'int' || type === 'integer' || type === 'long';
}

// Only BigInt and safe integers can represent whole numbers reliably here.
function isExactInteger(value: unknown): value is number | bigint {
    return typeof value === 'bigint' || Number.isSafeInteger(value);
}

// Java stores long values in 64 bits and int values in 32 bits.
function inJavaRange(value: number | bigint, type: string): boolean {
    return type === 'long'
        ? value >= -9223372036854775808n && value <= 9223372036854775807n
        : value >= -2147483648 && value <= 2147483647;
}

// Use double precision for both float and double values, including elements inside arrays.
export function normalizeFloatingValue(value: unknown, type: string): unknown {
    const normalized = type.toLowerCase().replace(/\s/g, '');
    if (normalized.endsWith('[]') && Array.isArray(value)) {
        // Skip arrays of other types to keep large integers exact.
        if (!normalized.startsWith('float') && !normalized.startsWith('double')) return value;
        const childType = normalized.slice(0, -2);
        return value.map(item => normalizeFloatingValue(item, childType));
    }
    if (normalized === 'double' || normalized === 'float') {
        if (typeof value === 'number' || typeof value === 'bigint' || isLosslessNumber(value)) {
            const number = Number(String(value));
            if (!Number.isFinite(number)) throw new FloatingPointRangeError('Value is outside the finite double range');
            return number;
        }
    }
    return value;
}

// Check numbers, null values and the structure of arrays and lists at each level.
function normalizeValue(value: unknown, type: string, location: string, language?: Language, nullable = false): unknown {
    const normalized = type.toLowerCase().replace(/\s/g, '');
    const list = /^list<(.+)>$/.exec(normalized);
    const array = normalized.endsWith('[]');
    // Lists can contain null elements, but arrays of primitive values cannot.
    if (value === null) {
        if (nullable || list || array || !['int', 'integer', 'long', 'double', 'float', 'boolean', 'bool', 'char'].includes(normalized)) return value;
        throw new Error(`${location}: null is not allowed for ${type}`);
    }
    if (list || array) {
        if (!Array.isArray(value)) throw new Error(`${location}: expected ${type}`);
        const childType = list ? list[1] : normalized.slice(0, -2);
        const integers = isIntegerType(childType);
        return value.map((item, index) => {
            // Skip building an error location for each valid integer in a large array.
            if (integers && isExactInteger(item) && (language !== 'java' || inJavaRange(item, childType))) return item;
            return normalizeValue(item, childType, `${location}[${index}]`, language, Boolean(list));
        });
    }
    if (isIntegerType(normalized)) {
        if (!isExactInteger(value)) {
            throw new Error(`${location}: expected an exact integer for ${type}`);
        }
        if (language === 'java' && !inJavaRange(value, normalized)) {
            throw new Error(`${location}: value is outside Java ${normalized === 'long' ? 'long' : 'int'} range`);
        }
        return value;
    }
    if (normalized === 'double' || normalized === 'float') {
        const number = normalizeFloatingValue(value, normalized);
        if (typeof number !== 'number' || !Number.isFinite(number)) throw new Error(`${location}: expected a finite double (float is a double alias)`);
        return number;
    }
    // Return other values unchanged, even if a string was supplied for a boolean.
    return value;
}

// Skip these checks when the problem has no params field.
// Otherwise, check numbers, null values and the structure of arrays and lists in the inputs.
// Apply the same rules to a non-null output only if the problem declares a return type.
export function normalizeTestcases(testcases: Testcase[], metadata?: ProblemMetadata, language?: Language): Testcase[] {
    if (!metadata?.params) return testcases;
    return testcases.map((testcase, index) => {
        const input = { ...testcase.input };
        for (const param of metadata.params!) {
            input[param.name] = normalizeValue(input[param.name], param.type, `Testcase ${index + 1} input.${param.name}`, language);
        }
        // Skip the return type check for any null output, including the placeholder used by custom runs.
        const output = metadata.returnType && testcase.output !== null ?
            normalizeValue(testcase.output, metadata.returnType, `Testcase ${index + 1} output`, language) : testcase.output;
        return { input, output };
    });
}
