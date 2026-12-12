import { isLosslessNumber, LosslessNumber, parse, stringify } from 'lossless-json';

// Read the original digits before JavaScript can round a large integer.
// Use BigInt for whole numbers beyond the safe range of Number.
function parseNumber(token: string): number | bigint | LosslessNumber {
    // Every integer with up to 15 decimal digits fits exactly in a Number.
    // Treat negative zero as zero for comparisons.
    if (/^-?\d{1,15}$/.test(token)) return token === '-0' ? 0 : Number(token);

    const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token)!;
    const fraction = match[3] || '';
    // The exponent and fraction length tell us how far to move the decimal point.
    const digits = match[2] + fraction;
    const scale = Number(match[4] || 0) - fraction.length;
    let integer: string | undefined;
    // After moving the decimal point, only discard fractional digits if they are all zeros.
    // Limit how many zeros an exponent can add to avoid building huge strings.
    if (/^0+$/.test(digits)) integer = '0';
    else if (scale >= 0 && scale <= 1_000_000) integer = digits + '0'.repeat(scale);
    else if (scale < 0 && -scale < digits.length && /^0+$/.test(digits.slice(scale))) integer = digits.slice(0, scale);
    if (integer !== undefined) {
        const exact = BigInt(match[1] + integer);
        return exact >= BigInt(Number.MIN_SAFE_INTEGER) && exact <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(exact) : exact;
    }
    const number = Number(token);
    // A fraction can round to an integer or even to zero.
    // Keep the original text if conversion hides a fraction or produces infinity.
    return Number.isFinite(number) && !Number.isInteger(number) ? number : new LosslessNumber(token);
}

// Parse numeric values exactly when possible and leave quoted numbers as strings.
export function parseJson(text: string): unknown {
    return parse(text, undefined, { parseNumber });
}

// Write large integers as unquoted JSON numbers so files and API responses keep every digit.
export function stringifyJson(value: unknown, space?: number): string {
    const result = stringify(value, undefined, space);
    if (result === undefined) throw new TypeError('Value is not JSON serializable');
    return result;
}

export { isLosslessNumber };
