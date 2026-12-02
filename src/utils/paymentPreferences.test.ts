import { describe, expect, it } from 'vitest';
import {
    createDefaultPaymentPreferences,
    getOpenMode,
    getOpenablePayIds,
    getPayRouteStatus,
    hasMeaningfulPaymentPreferences,
    movePaymentMethod,
    orderPayMethods,
    parsePaymentPreferences,
    setPaymentMethodOrder,
    setPayRouteCheck,
} from './paymentPreferences';

const shinhanKakaoSpay = { payId: 'kakaopay', mode: 'SAMSUNG_PAY', cardCompany: '신한카드' } as const;

describe('payment preferences', () => {
    it('starts on the card with no saved modes or findings', () => {
        expect(parsePaymentPreferences(undefined, '로컬')).toEqual(createDefaultPaymentPreferences());
    });

    it('drops entries this version does not know instead of failing', () => {
        expect(parsePaymentPreferences({
            defaultMethod: 'tosspay',
            openModes: { kakaopay: 'CODE', tosspay: 'CODE', naverpay: 'NFC' },
            routeChecks: [
                { ...shinhanKakaoSpay, cardBenefitApplied: true, checkedAt: '2026-11-10T01:00:00.000Z' },
                { payId: 'tosspay', mode: 'CODE', cardCompany: '신한카드', cardBenefitApplied: true, checkedAt: '2026-11-10T01:00:00.000Z' },
                { ...shinhanKakaoSpay, cardBenefitApplied: 'yes', checkedAt: '2026-11-10T01:00:00.000Z' },
            ],
        }, '로컬')).toEqual({
            defaultMethod: 'CARD',
            methodOrder: ['CARD', 'kakaopay', 'naverpay'],
            openModes: { kakaopay: 'CODE' },
            routeChecks: [
                { ...shinhanKakaoSpay, cardBenefitApplied: true, checkedAt: '2026-11-10T01:00:00.000Z' },
            ],
        });
        expect(() => parsePaymentPreferences('CARD', '계정')).toThrow('결제수단 설정');
    });

    it('opens in the saved mode, then the mode this browser used last, then Samsung Pay', () => {
        const saved = { ...createDefaultPaymentPreferences(), openModes: { naverpay: 'CODE' as const } };
        expect(getOpenMode(saved, 'naverpay', 'SAMSUNG_PAY')).toBe('CODE');
        expect(getOpenMode(saved, 'kakaopay', 'CODE')).toBe('CODE');
        expect(getOpenMode(saved, 'kakaopay')).toBe('SAMSUNG_PAY');
    });

    it('keeps one finding per pay, mode and card company', () => {
        const base = createDefaultPaymentPreferences();
        expect(getPayRouteStatus(base, shinhanKakaoSpay)).toBe('UNCHECKED');

        const applied = setPayRouteCheck(base, shinhanKakaoSpay, true);
        expect(getPayRouteStatus(applied, shinhanKakaoSpay)).toBe('APPLIED');
        expect(getPayRouteStatus(applied, { ...shinhanKakaoSpay, mode: 'CODE' })).toBe('UNCHECKED');
        expect(getPayRouteStatus(applied, { ...shinhanKakaoSpay, cardCompany: '국민카드' })).toBe('UNCHECKED');

        const notApplied = setPayRouteCheck(applied, shinhanKakaoSpay, false);
        expect(notApplied.routeChecks).toHaveLength(1);
        expect(getPayRouteStatus(notApplied, shinhanKakaoSpay)).toBe('NOT_APPLIED');
        expect(setPayRouteCheck(notApplied, shinhanKakaoSpay, undefined).routeChecks).toEqual([]);
    });

    it('shows only pays the user has, counting GoodDeal as KakaoPay', () => {
        expect(getOpenablePayIds(['naverpay', 'tosspay', 'kakaopay'])).toEqual(['kakaopay', 'naverpay']);
        expect(getOpenablePayIds(['kakaopay-gooddeal'])).toEqual(['kakaopay']);
        expect(getOpenablePayIds([])).toEqual([]);
    });

    it('orders Samsung Pay, KakaoPay, then Naver Pay by default', () => {
        const preferences = createDefaultPaymentPreferences();
        expect(preferences.methodOrder).toEqual(['CARD', 'kakaopay', 'naverpay']);
        expect(hasMeaningfulPaymentPreferences(preferences)).toBe(false);
    });

    it('reads a saved order, dropping unknown and repeated methods and adding missing ones', () => {
        expect(parsePaymentPreferences({
            methodOrder: ['naverpay', 'tosspay', 'naverpay', 'CARD'],
        }, '로컬')).toMatchObject({
            defaultMethod: 'naverpay',
            methodOrder: ['naverpay', 'CARD', 'kakaopay'],
        });
    });

    it('opens workspaces saved before the order with their default pay first', () => {
        expect(parsePaymentPreferences({ defaultMethod: 'naverpay' }, '로컬').methodOrder)
            .toEqual(['naverpay', 'CARD', 'kakaopay']);
        expect(parsePaymentPreferences({ defaultMethod: 'CARD' }, '로컬').methodOrder)
            .toEqual(['CARD', 'kakaopay', 'naverpay']);
    });

    it('moves a method and keeps the old default field in step', () => {
        const moved = movePaymentMethod(['CARD', 'kakaopay', 'naverpay'], 'naverpay', -1);
        expect(moved).toEqual(['CARD', 'naverpay', 'kakaopay']);
        expect(movePaymentMethod(moved, 'CARD', -1)).toEqual(moved);

        const saved = setPaymentMethodOrder(createDefaultPaymentPreferences(), ['kakaopay']);
        expect(saved.methodOrder).toEqual(['kakaopay', 'CARD', 'naverpay']);
        expect(saved.defaultMethod).toBe('kakaopay');
        expect(hasMeaningfulPaymentPreferences(saved)).toBe(true);
    });

    it('shows only the methods this payment can use, in the saved order', () => {
        expect(orderPayMethods(['CARD', 'kakaopay', 'naverpay'], ['naverpay', 'CARD', 'kakaopay']))
            .toEqual(['naverpay', 'CARD', 'kakaopay']);
        // A pay whose button is hidden on this phone cannot lead the row.
        expect(orderPayMethods(['CARD', 'naverpay'], ['kakaopay', 'naverpay', 'CARD']))
            .toEqual(['naverpay', 'CARD']);
    });
});
