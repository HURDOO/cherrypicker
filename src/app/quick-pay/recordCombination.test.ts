import { describe, expect, it } from 'vitest';
import type { BenefitCombination, CombinationStep } from '@/types';
import {
    findOpenedCombination,
    getConfirmableSteps,
    pickRecordedCombination,
} from './recordCombination';

const step = (
    providerId: string,
    benefitAmount: number,
    certainty: CombinationStep['certainty'] = 'CONFIRMED',
    extra: Partial<CombinationStep> = {},
): CombinationStep => ({
    id: `promotion:${providerId}`,
    promotionId: providerId,
    layer: 'DISCOUNT',
    providerId,
    providerName: providerId,
    title: `${providerId} 할인`,
    certainty,
    benefitAmount,
    amountBefore: 10_000,
    amountAfter: 10_000 - benefitAmount,
    isImmediate: true,
    ...extra,
} as CombinationStep);

const combination = (
    id: string,
    options: { cardId?: string; payProviderId?: string; steps?: CombinationStep[] },
): BenefitCombination => {
    const steps = options.steps ?? [];
    const confirmedValue = steps
        .filter(item => item.certainty === 'CONFIRMED')
        .reduce((total, item) => total + item.benefitAmount, 0);
    const conditionalValue = steps
        .filter(item => item.certainty === 'CONDITIONAL')
        .reduce((total, item) => total + item.benefitAmount, 0);
    return {
        id,
        fundingType: 'CARD',
        ...(options.cardId && { cardId: options.cardId }),
        ...(options.payProviderId && { payProviderId: options.payProviderId }),
        steps,
        confirmedValue,
        conditionalValue,
        estimatedValue: 0,
        immediateDiscount: confirmedValue,
        laterReward: 0,
        payableAmount: 10_000 - confirmedValue,
        warnings: [],
        requiredChecks: [],
    };
};

describe('recording a bracket payment', () => {
    const opened = combination('opened', {
        cardId: 'deep-dream',
        payProviderId: 'kakaopay',
        steps: [step('skt', 500), step('kakaopay', 300)],
    });

    it('keeps the way the user paid even when another route is best at the real amount', () => {
        const best = combination('best', {
            cardId: 'hey-young',
            steps: [step('skt', 500), step('card', 1_200)],
        });
        const same = combination('same', {
            cardId: 'deep-dream',
            payProviderId: 'kakaopay',
            steps: [step('skt', 600), step('kakaopay', 300)],
        });

        expect(pickRecordedCombination([best, same], opened)?.id).toBe('same');
    });

    it('falls back to the same card and pay when the discounts differ at the real amount', () => {
        const best = combination('best', { cardId: 'hey-young', steps: [step('card', 900)] });
        const sameRoute = combination('route', {
            cardId: 'deep-dream',
            payProviderId: 'kakaopay',
            steps: [step('kakaopay', 300)],
        });

        expect(findOpenedCombination([best, sameRoute], opened)?.id).toBe('route');
    });

    it('does not record an unconfirmed condition and uses the route without it', () => {
        const withCondition = combination('conditional', {
            cardId: 'deep-dream',
            payProviderId: 'kakaopay',
            steps: [step('skt', 500, 'CONDITIONAL'), step('kakaopay', 300)],
        });
        const without = combination('plain', {
            cardId: 'deep-dream',
            payProviderId: 'kakaopay',
            steps: [step('kakaopay', 300)],
        });

        expect(pickRecordedCombination([withCondition, without], opened)?.id).toBe('plain');
    });

    it('uses the best recordable combination when nothing matches the opened route', () => {
        const other = combination('other', { cardId: 'hey-young', steps: [step('card', 900)] });

        expect(pickRecordedCombination([other], opened)?.id).toBe('other');
        expect(pickRecordedCombination([other], undefined)?.id).toBe('other');
        expect(pickRecordedCombination([], opened)).toBeUndefined();
    });

    it('lists the conditions the user can confirm', () => {
        const withCondition = combination('conditional', {
            cardId: 'deep-dream',
            steps: [
                step('skt', 500, 'CONDITIONAL', { requiresConfirmation: true }),
                step('card', 300, 'CONFIRMED', {
                    promotionId: undefined,
                    confirmationId: 'card-rule:r1',
                    requiresConfirmation: true,
                }),
                step('kakaopay', 300),
            ],
        });

        expect(getConfirmableSteps(withCondition).map(item => item.conditionId))
            .toEqual(['skt', 'card-rule:r1']);
    });
});
