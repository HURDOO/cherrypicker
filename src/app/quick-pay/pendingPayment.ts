'use client';

import { useCallback, useEffect, useRef } from 'react';

const STORAGE_KEY = 'cherrypicker:pending-payment';
/** After this long the payment is too old to ask about when the page comes back. */
export const PENDING_PAYMENT_TTL_MS = 30 * 60 * 1000;

export interface PendingPayment {
    brandId: string;
    /** `from` of the amount bracket whose app button was tapped. */
    bracketFrom: number;
    openedAt: number;
}

export function parsePendingPayment(raw: string | null, now: number): PendingPayment | undefined {
    if (!raw) return undefined;
    try {
        const value = JSON.parse(raw) as Partial<PendingPayment>;
        if (
            typeof value.brandId !== 'string' ||
            typeof value.bracketFrom !== 'number' ||
            typeof value.openedAt !== 'number' ||
            value.openedAt > now ||
            now - value.openedAt > PENDING_PAYMENT_TTL_MS
        ) return undefined;
        return { brandId: value.brandId, bracketFrom: value.bracketFrom, openedAt: value.openedAt };
    } catch {
        return undefined;
    }
}

const readStored = () => {
    try {
        return window.sessionStorage.getItem(STORAGE_KEY);
    } catch {
        return null;
    }
};

const writeStored = (value: PendingPayment | undefined) => {
    try {
        if (value) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
        else window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // Without storage the question is still asked while the page stays alive.
    }
};

/**
 * Asks once the user comes back from a payment app opened for this brand. The page may be
 * kept alive (visibility returns) or reloaded by the browser (the stored payment is found).
 */
export function usePaymentReturn(brandId: string, onReturn: (payment: PendingPayment) => void) {
    const pending = useRef<PendingPayment | undefined>(undefined);
    const left = useRef(false);
    const onReturnRef = useRef(onReturn);
    useEffect(() => {
        onReturnRef.current = onReturn;
    }, [onReturn]);

    useEffect(() => {
        const stored = parsePendingPayment(readStored(), Date.now());
        if (stored?.brandId === brandId) onReturnRef.current(stored);
        else if (!stored) writeStored(undefined);

        const onVisibility = () => {
            if (!pending.current) return;
            if (document.visibilityState === 'hidden') {
                left.current = true;
                return;
            }
            if (!left.current) return;
            const payment = pending.current;
            left.current = false;
            pending.current = undefined;
            onReturnRef.current(payment);
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [brandId]);

    const markOpened = useCallback((bracketFrom: number) => {
        const payment = { brandId, bracketFrom, openedAt: Date.now() };
        pending.current = payment;
        left.current = false;
        writeStored(payment);
    }, [brandId]);

    /** Forget the payment once it is recorded or dismissed. */
    const clear = useCallback(() => {
        pending.current = undefined;
        left.current = false;
        writeStored(undefined);
    }, []);

    return { markOpened, clear };
}
