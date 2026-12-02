// Code 128 for the digit-only membership numbers that KT and U+ print under their barcode.
// Bar and space widths per symbol value, from ISO/IEC 15417. Each pattern starts with a bar.
const PATTERNS = [
    '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
    '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
    '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
    '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
    '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
    '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
    '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
    '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
    '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
    '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
    '114131', '311141', '411131', '211412', '211214', '211232',
];
const STOP = '2331112';
const START_B = 104;
const START_C = 105;
const CODE_B = 100;

export const MEMBERSHIP_NUMBER_PATTERN = /^\d{8,24}$/;

/** Symbol values for a digit string: Code C pairs, switching to Code B for an odd last digit. */
export function code128Values(digits: string): number[] {
    if (!/^\d+$/.test(digits)) throw new Error('Only digits are supported');
    const values: number[] = [];
    if (digits.length === 1) {
        values.push(START_B, Number(digits) + 16);
    } else {
        values.push(START_C);
        const pairs = digits.length - (digits.length % 2);
        for (let index = 0; index < pairs; index += 2) values.push(Number(digits.slice(index, index + 2)));
        if (pairs < digits.length) values.push(CODE_B, Number(digits.at(-1)) + 16);
    }
    const checksum = values.reduce((sum, value, index) => sum + value * Math.max(index, 1), 0) % 103;
    return [...values, checksum];
}

/** Module widths of the whole symbol, alternating bar and space and starting with a bar. */
export function code128Widths(digits: string): number[] {
    return [...code128Values(digits).map(value => PATTERNS[value]), STOP]
        .join('')
        .split('')
        .map(Number);
}

export const CODE128_PATTERNS = PATTERNS;
