import type { BenefitCombination, CombinationStep } from '@/types';
import { getCombinationActionKey } from './amountBrackets';

const sameRoute = (a: BenefitCombination, b: BenefitCombination) => (
    (a.cardId ?? '') === (b.cardId ?? '') &&
    a.fundingType === b.fundingType &&
    (a.payProviderId ?? '') === (b.payProviderId ?? '')
);

/**
 * The combination at the paid amount that matches what the user was shown: the same actions
 * first, then the same card, funding and pay. Combinations are expected best first.
 */
export function findOpenedCombination(
    combinations: readonly BenefitCombination[],
    opened: BenefitCombination | undefined,
): BenefitCombination | undefined {
    if (!opened) return undefined;
    const key = getCombinationActionKey(opened);
    return combinations.find(item => getCombinationActionKey(item) === key) ??
        combinations.find(item => sameRoute(item, opened));
}

/**
 * The combination to record for a payment made from a bracket. Records keep the way the user
 * actually paid, and only the benefit follows the real amount. A combination that still has an
 * unconfirmed condition cannot be recorded, so an unchecked condition falls back to the same
 * route without it, and then to the best recordable one.
 */
export function pickRecordedCombination(
    combinations: readonly BenefitCombination[],
    opened: BenefitCombination | undefined,
): BenefitCombination | undefined {
    const recordable = combinations.filter(
        item => !item.steps.some(step => step.certainty === 'CONDITIONAL'),
    );
    return findOpenedCombination(recordable, opened) ?? recordable[0];
}

/** Steps whose condition the user can confirm, confirmed or not yet. */
export function getConfirmableSteps(
    combination: BenefitCombination | undefined,
): Array<CombinationStep & { conditionId: string }> {
    return (combination?.steps ?? []).flatMap(step => {
        const conditionId = step.confirmationId ?? step.promotionId;
        return step.requiresConfirmation && conditionId ? [{ ...step, conditionId }] : [];
    });
}
