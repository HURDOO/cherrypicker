import { describe, expect, it } from 'vitest';
import { buildKtManualOfferDraft, KT_MANUAL_BENEFITS } from './kt-membership-manual-benefits';
import { normalizePromotionDraft } from './promotion-input';

const draftWithDays = (daysOfWeek: unknown) => {
    const draft = buildKtManualOfferDraft(KT_MANUAL_BENEFITS[0]) as Record<string, unknown>;
    return {
        ...draft,
        condition: { ...(draft.condition as Record<string, unknown>), daysOfWeek },
    };
};

describe('normalizePromotionDraft', () => {
    it('keeps the weekdays a reviewed promotion applies on', () => {
        expect(normalizePromotionDraft(draftWithDays(['TUE'])).condition.daysOfWeek)
            .toEqual(['TUE']);
        expect(normalizePromotionDraft(draftWithDays([])).condition.daysOfWeek)
            .toBeUndefined();
    });

    it('rejects a weekday it does not know', () => {
        expect(() => normalizePromotionDraft(draftWithDays(['TUESDAY'])))
            .toThrow('혜택 적용 요일이 올바르지 않습니다.');
    });
});
