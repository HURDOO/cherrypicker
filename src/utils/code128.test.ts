import { describe, expect, it } from 'vitest';

import { CODE128_PATTERNS, code128Values, code128Widths, MEMBERSHIP_NUMBER_PATTERN } from './code128';

const decode = (widths: number[]) => {
    const values: number[] = [];
    for (let index = 0; index + 7 < widths.length; index += 6) {
        values.push(CODE128_PATTERNS.indexOf(widths.slice(index, index + 6).join('')));
    }
    return values;
};

describe('Code 128', () => {
    it('has 106 distinct 11-module patterns', () => {
        expect(CODE128_PATTERNS).toHaveLength(106);
        expect(new Set(CODE128_PATTERNS).size).toBe(106);
        CODE128_PATTERNS.forEach(pattern => {
            expect([...pattern].reduce((sum, width) => sum + Number(width), 0)).toBe(11);
        });
    });

    it('encodes an even digit string as Code C pairs with the checksum', () => {
        // Checked against JsBarcode 3.11.6 CODE128C on 2026-12-02.
        // 105 + 12·1 + 34·2 + 56·3 + 78·4 = 665, 665 mod 103 = 47.
        expect(code128Values('12345678')).toEqual([105, 12, 34, 56, 78, 47]);
        expect(code128Values('0000111122223333')).toEqual([105, 0, 0, 11, 11, 22, 22, 33, 33, 95]);
    });

    it('switches to Code B for an odd last digit', () => {
        // 105 + 12 + 34·2 + 56·3 + 78·4 + 100·5 + 25·6 = 1315, mod 103 = 79.
        expect(code128Values('123456789')).toEqual([105, 12, 34, 56, 78, 100, 25, 79]);
        expect(code128Values('7')).toEqual([104, 23, (104 + 23) % 103]);
    });

    it('lays out every symbol, then the stop pattern', () => {
        const widths = code128Widths('1234567890123');
        expect(decode(widths)).toEqual(code128Values('1234567890123'));
        expect(widths.slice(-7).join('')).toBe('2331112');
        expect(() => code128Widths('12a4')).toThrow();
    });

    it('accepts membership numbers of 8 to 24 digits', () => {
        expect(MEMBERSHIP_NUMBER_PATTERN.test('1234567890123456')).toBe(true);
        expect(MEMBERSHIP_NUMBER_PATTERN.test('1234567')).toBe(false);
        expect(MEMBERSHIP_NUMBER_PATTERN.test('1234 5678 9012')).toBe(false);
    });
});
