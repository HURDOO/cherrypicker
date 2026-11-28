import { describe, expect, it } from 'vitest';
import { parsePendingPayment, PENDING_PAYMENT_TTL_MS } from './pendingPayment';

const now = 1_800_000_000_000;
const stored = (value: object) => JSON.stringify(value);

describe('pending payment', () => {
    it('reads a payment opened a moment ago', () => {
        expect(parsePendingPayment(stored({ brandId: 'cu', bracketFrom: 5_000, openedAt: now - 60_000 }), now))
            .toEqual({ brandId: 'cu', bracketFrom: 5_000, openedAt: now - 60_000 });
    });

    it('forgets a payment that is too old, from the future, broken or missing', () => {
        expect(parsePendingPayment(
            stored({ brandId: 'cu', bracketFrom: 5_000, openedAt: now - PENDING_PAYMENT_TTL_MS - 1 }),
            now,
        )).toBeUndefined();
        expect(parsePendingPayment(stored({ brandId: 'cu', bracketFrom: 5_000, openedAt: now + 1 }), now))
            .toBeUndefined();
        expect(parsePendingPayment(stored({ brandId: 'cu', openedAt: now }), now)).toBeUndefined();
        expect(parsePendingPayment('{', now)).toBeUndefined();
        expect(parsePendingPayment(null, now)).toBeUndefined();
    });
});
