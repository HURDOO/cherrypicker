import { describe, expect, it } from 'vitest';
import type {
    BenefitRule,
    Card,
    PromotionOffer,
    PromotionProvider,
    UserBenefitProfile,
} from '@/types';
import {
    calculateBestCombinations,
    createDeterministicCombinationId,
    type CombinationEngineInput,
    type CombinationEngineMetrics,
} from './combination';

const providers: PromotionProvider[] = [
    { id: 'skt', name: 'T멤버십', kind: 'TELECOM', isActive: true, sortOrder: 0 },
    { id: 't-universe', name: 'T우주', kind: 'SUBSCRIPTION', isActive: true, sortOrder: 1 },
    { id: 'naverpay', name: 'Npay', kind: 'PAY', isActive: true, sortOrder: 1 },
    {
        id: 'kakaopay-gooddeal',
        name: '카카오페이 굿딜',
        kind: 'GOODDEAL',
        isActive: true,
        sortOrder: 2,
    },
];

const card: Card = {
    id: 'card-1',
    name: '테스트 카드',
    company: '테스트카드',
    color: 'bg-blue-500',
    limitTable: [],
};

const verifiedPerformancePolicy: NonNullable<Card['performancePolicy']> = {
    version: 1,
    exclusionRules: [{
        id: 'excluded_discount',
        when: { op: 'CARD_DISCOUNT_APPLIED', ruleIds: ['excluded_discount_rule'] },
        reason: '특정 할인 적용 매출은 실적에서 제외됩니다.',
        sourceUrl: 'https://example.com/card-policy',
        quote: '특정 할인 적용 매출 전체 실적 제외',
    }],
};

const cardRule: BenefitRule = {
    id: 'rule-1',
    cardId: card.id,
    includedBrands: ['brand-1'],
    excludedBrands: [],
    description: '브랜드 5% 할인',
    detail: '',
    condition: {},
    action: { type: 'PERCENT', value: 5 },
    limitConfig: {},
};

const profile: UserBenefitProfile = {
    telecomMemberships: [{ providerId: 'skt', tier: 'VIP', mode: 'DISCOUNT' }],
    subscriptions: [{ providerId: 't-universe', productName: '우주패스 쇼핑' }],
    enabledPayProviderIds: ['naverpay', 'kakaopay-gooddeal'],
    moneyEnabled: true,
    pointsEnabled: true,
    pointValue: 1,
    smallBenefitThreshold: 100,
};

const offer = (
    id: string,
    overrides: Partial<PromotionOffer>
): PromotionOffer => {
    const baseCondition: PromotionOffer['condition'] = {
        amountBasis: 'REMAINING_AMOUNT',
        telecomModes: ['DISCOUNT'],
    };
    return {
        id,
        providerId: 'skt',
        layer: 'DISCOUNT',
        title: id,
        description: '',
        brandIds: ['brand-1'],
        categoryIds: [],
        channels: ['ALL'],
        action: { type: 'PERCENT', value: 10 },
        compatibility: {},
        limitConfig: {},
        certainty: 'CONFIRMED',
        status: 'PUBLISHED',
        sourceUrl: 'https://example.com',
        ...overrides,
        condition: { ...baseCondition, ...overrides.condition },
    };
};

const input = (
    promotions: PromotionOffer[],
    overrides: Partial<CombinationEngineInput> = {}
): CombinationEngineInput => ({
    target: {
        kind: 'BRAND',
        brand: { id: 'brand-1', name: '테스트 브랜드', categoryId: 'cafe' },
    },
    amount: 20_000,
    isOnline: false,
    cards: [card],
    rules: [cardRule],
    history: [],
    performances: [],
    promotions,
    providers,
    profile,
    now: new Date('2026-07-24T00:00:00.000Z'),
    ...overrides,
});

describe('calculateBestCombinations', () => {
    it('keeps an offer that cannot stack with other discounts out of other providers\' combinations', () => {
        const npay = offer('npay-cu', {
            providerId: 'naverpay',
            layer: 'PAY',
            action: { type: 'PERCENT', value: 40 },
            condition: { amountBasis: 'REMAINING_AMOUNT' },
            compatibility: {
                requiredPayProviderIds: ['naverpay'],
                allowedFundingTypes: ['MONEY', 'POINTS'],
                exclusiveWithOtherProviders: true,
            },
        });
        const universe = offer('universe-cu', {
            providerId: 't-universe',
            action: { type: 'PERCENT', value: 20 },
            condition: { amountBasis: 'REMAINING_AMOUNT', requiredSubscriptionProducts: ['우주패스 쇼핑'] },
        });

        const result = calculateBestCombinations(input([npay, universe], { amount: 10_000, rules: [] }));

        expect(result.combinations.some(combination => {
            const ids = combination.steps.map(step => step.promotionId);
            return ids.includes('npay-cu') && ids.includes('universe-cu');
        })).toBe(false);
        expect(result.combinations[0].steps.map(step => step.promotionId)).toEqual(['npay-cu']);
        expect(result.combinations[0].confirmedValue).toBe(4_000);
    });


    it('ranks a plain card payment above an equal pay app payment that adds nothing', () => {
        const result = calculateBestCombinations(input([], { rules: [] }));

        expect(result.combinations[0]).toEqual(expect.objectContaining({ confirmedValue: 0 }));
        expect(result.combinations[0].payProviderId).toBeUndefined();
    });

    it('drops pay routes that add nothing over paying directly', () => {
        const result = calculateBestCombinations(input([], { rules: [] }));

        expect(result.combinations.map(item => [item.payProviderId, item.fundingType])).toEqual([
            [undefined, 'CARD'],
        ]);
    });

    it('keeps money through a pay when there is no card to pay with directly', () => {
        const result = calculateBestCombinations(input([], { cards: [], rules: [] }));

        expect(result.combinations.map(item => [item.payProviderId, item.fundingType])).toEqual([
            ['naverpay', 'MONEY'],
        ]);
    });

    it('treats pay points as part of a money payment', () => {
        const result = calculateBestCombinations(input([
            offer('npay-points', {
                providerId: 'naverpay',
                layer: 'PAY',
                action: { type: 'FLAT', value: 1_000 },
                condition: { amountBasis: 'REMAINING_AMOUNT' },
                compatibility: {
                    requiredPayProviderIds: ['naverpay'],
                    allowedFundingTypes: ['POINTS'],
                },
            }),
        ], { rules: [] }));

        expect(result.combinations.some(item => item.fundingType === 'POINTS')).toBe(false);
        expect(result.combinations[0]).toEqual(expect.objectContaining({
            payProviderId: 'naverpay',
            fundingType: 'MONEY',
            confirmedValue: 1_000,
        }));
    });
    it('shows scenario-only card benefits as conditional until the user checks the facts', () => {
        const scenarioRule: BenefitRule = {
            ...cardRule,
            id: 'scenario-rule',
            includedBrands: [],
            category: 'movie',
            action: { type: 'FLAT', value: 0 },
            program: {
                languageVersion: 1,
                target: {
                    purchaseScenario: {
                        id: 'home_game_ticket',
                        label: '홈경기 입장권',
                        requiredChecks: ['정규시즌 홈경기인지 확인'],
                    },
                },
                eligibility: { op: 'literal', value: true },
                benefit: { op: 'literal', value: 5_000 },
                usesCardLimit: false,
            },
        };
        const scenarioInput = input([], {
            target: {
                kind: 'SCENARIO',
                scenarioId: 'home_game_ticket',
                label: '홈경기 입장권',
            },
            rules: [scenarioRule, cardRule],
            profile: { ...profile, enabledPayProviderIds: [] },
        });
        const pending = calculateBestCombinations(scenarioInput);
        expect(pending.target).toMatchObject({ kind: 'SCENARIO' });
        expect(pending.brandId).toBeUndefined();
        expect(pending.combinations.some(combination => (
            combination.confirmedValue === 0 &&
            combination.conditionalValue === 5_000 &&
            combination.requiredChecks.includes('정규시즌 홈경기인지 확인')
        ))).toBe(true);

        const checked = calculateBestCombinations({
            ...scenarioInput,
            confirmedConditionIds: ['card-rule:scenario-rule'],
        });
        expect(checked.combinations.some(combination => (
            combination.confirmedValue === 5_000 && combination.conditionalValue === 0
        ))).toBe(true);
        const generic = calculateBestCombinations({
            ...scenarioInput,
            target: { kind: 'GENERAL', label: 'NOL 티켓' },
        });
        expect(generic.combinations.some(combination => (
            combination.steps.some(step => step.ruleId === 'scenario-rule')
        ))).toBe(false);
    });

    it('uses the selected purchase-scenario amount for an item-specific rule', () => {
        const scenarioRule: BenefitRule = {
            ...cardRule,
            id: 'scenario-item-rule',
            includedBrands: [],
            condition: { itemSpecific: true },
            action: { type: 'FLAT', value: 0 },
            program: {
                languageVersion: 1,
                target: {
                    purchaseScenario: {
                        id: 'home_game_ticket',
                        label: '홈경기 입장권',
                        requiredChecks: ['정규시즌 홈경기인지 확인'],
                    },
                },
                eligibility: { op: 'input', name: 'ELIGIBLE_ITEM_AMOUNT_PROVIDED' },
                benefit: {
                    op: 'arithmetic',
                    operator: 'MULTIPLY',
                    operands: [
                        { op: 'input', name: 'ELIGIBLE_ITEM_AMOUNT' },
                        { op: 'literal', value: 0.25 },
                    ],
                },
                usesCardLimit: false,
            },
        };
        const scenarioInput = input([], {
            target: {
                kind: 'SCENARIO',
                scenarioId: 'home_game_ticket',
                label: '홈경기 입장권',
            },
            rules: [scenarioRule],
            profile: { ...profile, enabledPayProviderIds: [] },
        });
        const result = calculateBestCombinations(scenarioInput);
        expect(result.combinations.some(combination => (
            combination.conditionalValue === 5_000 &&
            combination.steps.some(step => step.ruleId === scenarioRule.id)
        ))).toBe(true);
        const explicit = calculateBestCombinations({
            ...scenarioInput,
            eligibleItemAmount: 6_000,
        });
        expect(explicit.combinations.some(combination => (
            combination.conditionalValue === 1_500 &&
            combination.steps.some(step => step.ruleId === scenarioRule.id)
        ))).toBe(true);
    });

    it('calculates only unscoped rules and offers for a general payment', () => {
        const generalRule: BenefitRule = {
            ...cardRule,
            id: 'general-card-rule',
            includedBrands: [],
            description: '국내 가맹점 1% 할인',
            action: { type: 'PERCENT', value: 1 },
        };
        const categoryRule: BenefitRule = {
            ...cardRule,
            id: 'category-card-rule',
            includedBrands: [],
            category: 'cafe',
            description: '카페 20% 할인',
            action: { type: 'PERCENT', value: 20 },
        };
        const generalOffer = offer('general-offer', {
            brandIds: [],
            categoryIds: [],
            title: '모든 결제 500원 할인',
            action: { type: 'FLAT', value: 500 },
        });
        const categoryOffer = offer('category-offer', {
            brandIds: [],
            categoryIds: ['cafe'],
            title: '카페 3천원 할인',
            action: { type: 'FLAT', value: 3_000 },
        });

        const result = calculateBestCombinations(input([
            offer('brand-offer', {}),
            categoryOffer,
            generalOffer,
        ], {
            target: { kind: 'GENERAL', label: '동네 문구점' },
            rules: [cardRule, categoryRule, generalRule],
            profile: { ...profile, enabledPayProviderIds: [] },
        }));
        const appliedIds = new Set(
            result.combinations.flatMap(combination =>
                combination.steps.flatMap(step => [step.promotionId, step.ruleId])
            ).filter((id): id is string => Boolean(id))
        );

        expect(result).toMatchObject({
            target: { kind: 'GENERAL', label: '동네 문구점' },
            itemSpecificOffers: [],
        });
        expect(result.brandId).toBeUndefined();
        expect(appliedIds).toContain('general-offer');
        expect(appliedIds).toContain('general-card-rule');
        expect(appliedIds).not.toContain('brand-offer');
        expect(appliedIds).not.toContain('category-offer');
        expect(appliedIds).not.toContain('rule-1');
        expect(appliedIds).not.toContain('category-card-rule');
    });

    it('creates browser-safe deterministic combination IDs', () => {
        const value = JSON.stringify({
            payProviderId: 'naverpay',
            fundingType: 'CARD',
            cardId: 'card-1',
            steps: ['promotion:npay', 'card:card-1:rule-1'],
        });

        expect(createDeterministicCombinationId(value)).toMatch(/^[a-f0-9]{20}$/);
        expect(createDeterministicCombinationId(value))
            .toBe(createDeterministicCombinationId(value));
        expect(createDeterministicCombinationId(`${value}:changed`))
            .not.toBe(createDeterministicCombinationId(value));
    });

    it('bounds combinatorial search and reports calculation metrics', () => {
        const stackableOffers = Array.from({ length: 8 }, (_, index) => offer(
            `stackable-${index}`,
            {
                action: { type: 'FLAT', value: 100 + index },
                compatibility: { allowStackWithSameLayer: true },
            }
        ));
        let measured: CombinationEngineMetrics | undefined;

        const result = calculateBestCombinations(input(stackableOffers, {
            profile: { ...profile, enabledPayProviderIds: [] },
        }), {
            maxWorkingStates: 8,
            onMetrics: metrics => {
                measured = metrics;
            },
        });

        expect(measured).toMatchObject({
            matchingOfferCount: 8,
            calculableOfferCount: 8,
            searchSpaceLimited: true,
            returnedCombinationCount: result.combinations.length,
        });
        expect(measured?.peakWorkingStateCount).toBeGreaterThan(8);
        expect(measured?.prunedWorkingStateCount).toBeGreaterThan(0);
        expect(measured?.stateTransitionCount).toBeGreaterThan(0);
        expect(measured?.durationMs).toBeGreaterThanOrEqual(0);
        expect(result.combinations).toHaveLength(8);
        expect(result.combinations.every(combination =>
            combination.warnings.some(warning => warning.includes('상위 조합'))
        )).toBe(true);
    });

    it('applies discount, pay, and verified card benefits in sequence', () => {
        const promotions = [
            offer('telecom', {}),
            offer('npay', {
                providerId: 'naverpay',
                layer: 'PAY',
                action: { type: 'FLAT', value: 1_000 },
                compatibility: {
                    requiredPayProviderIds: ['naverpay'],
                    allowedFundingTypes: ['CARD'],
                },
            }),
        ];
        const result = calculateBestCombinations(input(promotions, {
            routeVerifications: [{
                brandId: 'brand-1',
                payProviderId: 'naverpay',
                cardCompany: '테스트카드',
                channel: 'OFFLINE',
                cardBenefitEligible: true,
                certainty: 'CONFIRMED',
                evidenceUrl: 'https://example.com/evidence',
                verifiedAt: '2026-07-23T00:00:00.000Z',
            }],
        }));
        const best = result.combinations[0];

        expect(best.payProviderId).toBe('naverpay');
        expect(best.fundingType).toBe('CARD');
        expect(best.confirmedValue).toBe(3_850);
        expect(best.payableAmount).toBe(16_150);
        expect(best.steps.map(step => step.layer)).toEqual([
            'DISCOUNT',
            'PAY',
            'PAYMENT_METHOD',
        ]);
    });

    it('keeps stacked card benefits as separate persisted combination steps', () => {
        const instantRule: BenefitRule = {
            ...cardRule,
            id: 'instant-rule',
            condition: {
                stackableWithRuleIds: ['statement-rule'],
                applicationOrder: 1,
            },
            action: { type: 'PERCENT', value: 5, maxDiscount: 2_000 },
        };
        const statementRule: BenefitRule = {
            ...cardRule,
            id: 'statement-rule',
            condition: {
                stackableWithRuleIds: ['instant-rule'],
                applicationOrder: 2,
            },
            action: {
                type: 'PERCENT',
                value: 5,
                amountBasis: 'REMAINING_AMOUNT',
            },
        };
        const result = calculateBestCombinations(input([], {
            rules: [instantRule, statementRule],
            profile: { ...profile, enabledPayProviderIds: [] },
        }));
        const applied = result.combinations.find(combination => combination.cardId === card.id);

        expect(applied).toMatchObject({
            confirmedValue: 1_950,
            payableAmount: 18_050,
        });
        expect(applied?.steps.map(step => ({
            ruleId: step.ruleId,
            benefitAmount: step.benefitAmount,
        }))).toEqual([
            { ruleId: 'instant-rule', benefitAmount: 1_000 },
            { ruleId: 'statement-rule', benefitAmount: 950 },
        ]);
    });

    it('moves a card rule from conditional to confirmed after its check is acknowledged', () => {
        const conditionalRule: BenefitRule = {
            ...cardRule,
            condition: {
                confirmationRequired: true,
                requiredNote: '제외 거래가 아닌지 확인',
            },
        };
        const pending = calculateBestCombinations(input([], {
            rules: [conditionalRule],
            profile: { ...profile, enabledPayProviderIds: [] },
        })).combinations.find(combination => combination.cardId === card.id);
        const confirmed = calculateBestCombinations(input([], {
            rules: [conditionalRule],
            profile: { ...profile, enabledPayProviderIds: [] },
            confirmedConditionIds: ['card-rule:rule-1'],
        })).combinations.find(combination => combination.cardId === card.id);

        expect(pending).toMatchObject({
            confirmedValue: 0,
            conditionalValue: 1_000,
            payableAmount: 20_000,
            potentialPayableAmount: 19_000,
            requiredChecks: ['제외 거래가 아닌지 확인'],
        });
        expect(pending?.steps[0]).toMatchObject({
            certainty: 'CONDITIONAL',
            confirmationId: 'card-rule:rule-1',
            requiresConfirmation: true,
        });
        expect(confirmed).toMatchObject({
            confirmedValue: 1_000,
            conditionalValue: 0,
            payableAmount: 19_000,
        });
    });

    it('shows a benefit to check ahead of a route that saves nothing', () => {
        const conditionalOffer = offer('conditional-only', {
            action: { type: 'FLAT', value: 5_000 },
            condition: {
                amountBasis: 'ORIGINAL_AMOUNT',
                requiresEnrollment: true,
            },
        });
        const pending = calculateBestCombinations(input([conditionalOffer], {
            rules: [],
            profile: { ...profile, enabledPayProviderIds: [] },
        }));
        const confirmed = calculateBestCombinations(input([conditionalOffer], {
            rules: [],
            profile: { ...profile, enabledPayProviderIds: [] },
            confirmedConditionIds: [conditionalOffer.id],
        }));

        expect(pending.combinations[0]).toMatchObject({
            confirmedValue: 0,
            conditionalValue: 5_000,
            payableAmount: 20_000,
            potentialPayableAmount: 15_000,
        });
        expect(pending.combinations[0].steps[0]).toMatchObject({
            promotionId: conditionalOffer.id,
            certainty: 'CONDITIONAL',
        });
        expect(confirmed.combinations[0]).toMatchObject({
            confirmedValue: 5_000,
            payableAmount: 15_000,
        });
    });

    it('can prioritize a card that completes the next-month performance goal', () => {
        const highBenefitCard: Card = {
            ...card,
            id: 'card-2',
            name: '고할인 카드',
        };
        const highBenefitRule: BenefitRule = {
            ...cardRule,
            id: 'rule-2',
            cardId: highBenefitCard.id,
            action: { type: 'PERCENT', value: 20 },
        };
        const sharedInput = {
            cards: [{ ...card, performancePolicy: verifiedPerformancePolicy }, highBenefitCard],
            rules: [cardRule, highBenefitRule],
            profile: { ...profile, enabledPayProviderIds: [] },
            performanceGoals: [{
                cardId: card.id,
                performanceMonth: '2026-07',
                amount: 290_000,
                targetAmount: 300_000,
                source: 'USER' as const,
                projectedBenefitAmount: 1_000,
            }],
            performanceBenefitMonth: '2026-08',
        };

        const benefitFirst = calculateBestCombinations(input([], {
            ...sharedInput,
            priority: 'BENEFIT',
        }));
        const performanceFirst = calculateBestCombinations(input([], {
            ...sharedInput,
            priority: 'PERFORMANCE',
        }));

        expect(benefitFirst.combinations[0]).toMatchObject({
            cardId: highBenefitCard.id,
            confirmedValue: 4_000,
        });
        expect(performanceFirst.combinations[0]).toMatchObject({
            cardId: card.id,
            performanceProgress: {
                currentAmount: 290_000,
                targetAmount: 300_000,
                contributionAmount: 20_000,
                projectedAmount: 310_000,
                remainingBefore: 10_000,
                remainingAfter: 0,
                targetReached: true,
            },
        });
        expect(benefitFirst.combinations[0].performanceProgress).toBeUndefined();
    });

    it('does not promise performance progress for a card whose confirmed discount excludes the sale', () => {
        const exclusionCard: Card = {
            ...card,
            performancePolicy: {
                version: 1,
                exclusionRules: [{
                    id: 'discounted_sale',
                    when: { op: 'CARD_DISCOUNT_APPLIED' },
                    reason: '할인 매출 전체 실적 제외',
                    sourceUrl: 'https://card.kbcard.com/example',
                    quote: '할인 적용 매출 전체 제외',
                }],
            },
        };
        const result = calculateBestCombinations(input([], {
            cards: [exclusionCard, { ...card, id: 'ordinary-card', name: '일반 카드' }],
            profile: { ...profile, enabledPayProviderIds: [] },
            performanceGoals: [{
                cardId: card.id,
                performanceMonth: '2026-07',
                amount: 290_000,
                targetAmount: 300_000,
                source: 'USER',
                projectedBenefitAmount: 1_000,
            }],
            performanceBenefitMonth: '2026-08',
        }));
        expect(result.combinations[0]).toMatchObject({
            performanceContribution: { amount: 0, status: 'CONFIRMED' },
        });
        expect(result.combinations[0].performanceProgress).toBeUndefined();
        expect(result.combinations.find(combination =>
            combination.cardId === 'ordinary-card' && combination.fundingType === 'CARD'
        )?.performanceContribution).toMatchObject({ amount: 20_000, status: 'CONFIRMED' });
    });

    it('uses the full charge for performance progress without a card-specific exclusion', () => {
        const result = calculateBestCombinations(input([], {
            cards: [card],
            profile: { ...profile, enabledPayProviderIds: [] },
            performanceGoals: [{
                cardId: card.id,
                performanceMonth: '2026-07',
                amount: 290_000,
                targetAmount: 300_000,
                source: 'USER',
                projectedBenefitAmount: 1_000,
            }],
            performanceBenefitMonth: '2026-08',
            priority: 'PERFORMANCE',
        }));
        expect(result.combinations[0]).toMatchObject({
            performanceContribution: { amount: 20_000, status: 'CONFIRMED' },
            performanceProgress: { targetReached: true, contributionAmount: 20_000 },
        });
        expect(result.combinations[0].warnings).toEqual([]);
    });

    it('prefers goal progress when every immediate benefit is below the user threshold', () => {
        const performanceCard: Card = {
            ...card,
            id: 'performance-card',
            name: '실적 카드',
            performancePolicy: verifiedPerformancePolicy,
        };
        const smallBenefitCard: Card = {
            ...card,
            id: 'small-benefit-card',
            name: '소액 혜택 카드',
        };
        const smallBenefitRule: BenefitRule = {
            ...cardRule,
            id: 'small-benefit-rule',
            cardId: smallBenefitCard.id,
            action: { type: 'PERCENT', value: 0.3 },
        };
        const sharedInput = {
            cards: [performanceCard, smallBenefitCard],
            rules: [smallBenefitRule],
            profile: {
                ...profile,
                enabledPayProviderIds: [],
                smallBenefitThreshold: 100,
            },
            priority: 'BENEFIT' as const,
            performanceGoals: [{
                cardId: performanceCard.id,
                performanceMonth: '2026-07',
                amount: 290_000,
                targetAmount: 300_000,
                source: 'AUTOMATIC' as const,
                projectedBenefitAmount: 1_000,
            }],
            performanceBenefitMonth: '2026-08',
        };

        const defaultThreshold = calculateBestCombinations(input([], sharedInput));
        const lowerThreshold = calculateBestCombinations(input([], {
            ...sharedInput,
            profile: { ...sharedInput.profile, smallBenefitThreshold: 50 },
        }));

        expect(defaultThreshold.combinations[0]).toMatchObject({
            cardId: performanceCard.id,
            confirmedValue: 0,
            performanceProgress: { targetReached: true, contributionAmount: 20_000 },
        });
        expect(defaultThreshold.combinations.some(combination =>
            combination.cardId === smallBenefitCard.id && combination.confirmedValue === 60
        )).toBe(true);
        expect(lowerThreshold.combinations[0]).toMatchObject({
            cardId: smallBenefitCard.id,
            confirmedValue: 60,
        });
    });

    it('prefers the reached goal with the larger projected next-month benefit', () => {
        const lowerValueCard: Card = {
            ...card,
            id: 'lower-value-card',
            name: '낮은 예상 혜택 카드',
            performancePolicy: verifiedPerformancePolicy,
        };
        const higherValueCard: Card = {
            ...card,
            id: 'higher-value-card',
            name: '높은 예상 혜택 카드',
            performancePolicy: verifiedPerformancePolicy,
        };
        const result = calculateBestCombinations(input([], {
            cards: [lowerValueCard, higherValueCard],
            rules: [],
            profile: { ...profile, enabledPayProviderIds: [] },
            priority: 'BENEFIT',
            performanceGoals: [
                {
                    cardId: lowerValueCard.id,
                    performanceMonth: '2026-07',
                    amount: 290_000,
                    targetAmount: 300_000,
                    source: 'AUTOMATIC',
                    projectedBenefitAmount: 500,
                },
                {
                    cardId: higherValueCard.id,
                    performanceMonth: '2026-07',
                    amount: 290_000,
                    targetAmount: 300_000,
                    source: 'AUTOMATIC',
                    projectedBenefitAmount: 2_000,
                },
            ],
            performanceBenefitMonth: '2026-08',
        }));

        expect(result.combinations[0]).toMatchObject({
            cardId: higherValueCard.id,
            confirmedValue: 0,
            performanceProgress: {
                targetReached: true,
                projectedBenefitAmount: 2_000,
            },
        });
    });

    it('keeps an unverified pay-routed card benefit out of the confirmed total', () => {
        const result = calculateBestCombinations(input([
            offer('npay', {
                providerId: 'naverpay',
                layer: 'PAY',
                action: { type: 'FLAT', value: 1_000 },
                compatibility: { requiredPayProviderIds: ['naverpay'] },
            }),
        ]));
        const payCard = result.combinations.find(combination =>
            combination.payProviderId === 'naverpay' &&
            combination.fundingType === 'CARD' &&
            combination.steps.some(step => step.layer === 'PAY')
        );

        expect(payCard?.confirmedValue).toBe(1_000);
        expect(payCard?.estimatedValue).toBe(950);
        expect(payCard?.payableAmount).toBe(19_000);
        expect(payCard?.potentialPayableAmount).toBe(18_050);
        expect(payCard?.cardChargeAmount).toBe(19_000);
        expect(payCard?.warnings.join(' ')).toContain('MCC');
    });

    it('does not add a card benefit to money or points funding', () => {
        const result = calculateBestCombinations(input([
            offer('npay', {
                providerId: 'naverpay',
                layer: 'PAY',
                action: { type: 'FLAT', value: 1_000 },
                compatibility: { requiredPayProviderIds: ['naverpay'] },
            }),
        ]));
        const money = result.combinations.find(combination =>
            combination.payProviderId === 'naverpay' &&
            combination.fundingType === 'MONEY' &&
            combination.steps.some(step => step.layer === 'PAY')
        );

        expect(money?.steps.some(step => step.layer === 'PAYMENT_METHOD')).toBe(false);
        expect(money?.confirmedValue).toBe(1_000);
    });

    it('does not interrupt the basic flow for item-specific offers without an eligible subtotal', () => {
        const result = calculateBestCombinations(input([
            offer('cu-items', {
                condition: {
                    amountBasis: 'ELIGIBLE_ITEM_AMOUNT',
                    itemSpecific: true,
                    requiredNote: '행사 상품 합계 입력',
                },
            }),
        ]));

        expect(result.itemSpecificOffers).toEqual([{
            id: 'cu-items',
            title: 'cu-items',
            providerName: 'T멤버십',
            scope: 'PRODUCT_SET',
            calculationEligible: true,
            valueSemantics: 'EXACT',
            actionType: 'PERCENT',
            actionValue: 10,
            requiredNote: '행사 상품 합계 입력',
        }]);
        expect(result.combinations[0].steps.some(step => step.promotionId === 'cu-items')).toBe(false);
    });

    it('lists card product benefits and calculates them from the eligible subtotal only', () => {
        const itemRule: BenefitRule = {
            ...cardRule,
            id: 'card-item',
            description: '팝콘 스몰세트 무료',
            condition: {
                itemSpecific: true,
                eligibleItemSummary: '팝콘 스몰세트 가격',
            },
            action: { type: 'FIXED_PRICE', value: 0 },
            limitConfig: { monthlyCount: 1 },
        };
        const withoutSubtotal = calculateBestCombinations(input([], { rules: [itemRule] }));
        const withSubtotal = calculateBestCombinations(input([], {
            rules: [itemRule],
            eligibleItemAmount: 8_000,
        }));

        expect(withoutSubtotal.itemSpecificOffers).toEqual([{
            id: 'card-item',
            title: '팝콘 스몰세트 무료',
            providerName: '테스트 카드',
            scope: 'PRODUCT_SET',
            calculationEligible: true,
            valueSemantics: 'EXACT',
            actionType: 'FIXED_PRICE',
            actionValue: 0,
            eligibleItemSummary: '팝콘 스몰세트 가격',
        }]);
        expect(withoutSubtotal.combinations.flatMap(item => item.steps)
            .some(step => step.ruleId === 'card-item')).toBe(false);
        expect(withSubtotal.combinations.flatMap(item => item.steps)
            .find(step => step.ruleId === 'card-item')?.benefitAmount).toBe(8_000);
    });

    it('lists unpriced card benefits for the named merchant without pricing them', () => {
        const infoRule: BenefitRule = {
            ...cardRule,
            id: 'card-fuel-info',
            description: '주말 리터당 60원 할인',
            condition: { requiredNote: '주유량 기준이라 금액을 계산하지 않습니다.' },
            action: { type: 'FLAT', value: 0 },
        };
        const categoryInfoRule: BenefitRule = {
            ...infoRule,
            id: 'card-category-info',
            includedBrands: [],
            category: 'cafe',
            description: '상해보험',
        };
        const unlinkedItemInfo: BenefitRule = {
            ...infoRule,
            id: 'card-item-info',
            includedBrands: [],
            category: 'cafe',
            condition: { itemSpecific: true, eligibleItemSummary: '제휴 상품' },
        };
        const expired: BenefitRule = {
            ...infoRule,
            id: 'card-expired-info',
            condition: { endsAt: '2026-07-01' },
        };
        const otherNetwork: BenefitRule = {
            ...infoRule,
            id: 'card-visa-info',
            condition: { requiredCardNetwork: 'VISA' },
        };
        const onlineOnly: BenefitRule = {
            ...infoRule,
            id: 'card-online-info',
            platformType: 'ONLINE',
            description: '제휴 사이트 쿠폰 8% 할인',
            condition: {},
        };

        const result = calculateBestCombinations(input([], {
            cards: [{ ...card, network: 'MASTERCARD' }],
            rules: [infoRule, categoryInfoRule, unlinkedItemInfo, expired, otherNetwork, onlineOnly],
        }));

        expect(result.cardInformationRules).toEqual([{
            id: 'card-fuel-info',
            cardName: '테스트 카드',
            description: '주말 리터당 60원 할인',
            note: '주유량 기준이라 금액을 계산하지 않습니다.',
        }, {
            id: 'card-online-info',
            cardName: '테스트 카드',
            description: '제휴 사이트 쿠폰 8% 할인',
        }]);
        expect(result.itemSpecificOffers).toEqual([]);
        expect(result.combinations.flatMap(item => item.steps)
            .some(step => step.ruleId?.startsWith('card-'))).toBe(false);
    });

    it('lists a yearly-date item benefit only on its Korea Standard Time day', () => {
        const holidayRule: BenefitRule = {
            ...cardRule,
            id: 'holiday-item',
            condition: { itemSpecific: true, annualDates: ['10-01'] },
            action: { type: 'PERCENT', value: 30 },
        };
        const everydayRule: BenefitRule = {
            ...holidayRule,
            id: 'everyday-item',
            condition: { itemSpecific: true, excludedAnnualDates: ['10-01'] },
            action: { type: 'PERCENT', value: 10 },
        };
        const offersAt = (now: string) => calculateBestCombinations(input([], {
            rules: [holidayRule, everydayRule],
            now: new Date(now),
        })).itemSpecificOffers.map(offer => offer.id);

        expect(offersAt('2026-09-30T15:30:00.000Z')).toEqual(['holiday-item']);
        expect(offersAt('2026-10-01T15:30:00.000Z')).toEqual(['everyday-item']);
    });

    it('applies a weekday-only promotion only on that Korea Standard Time weekday', () => {
        const tuesdayOnly = offer('skt-tuesday', {
            condition: { amountBasis: 'ORIGINAL_AMOUNT', daysOfWeek: ['TUE'] },
        });
        const appliesAt = (now: string) => calculateBestCombinations(input([tuesdayOnly], {
            now: new Date(now),
        })).combinations.flatMap(item => item.steps)
            .some(step => step.promotionId === 'skt-tuesday');

        // 2026-11-24 is a Tuesday in Korea; the UTC evening before is already Tuesday there.
        expect(appliesAt('2026-11-23T14:30:00.000Z')).toBe(false);
        expect(appliesAt('2026-11-23T15:30:00.000Z')).toBe(true);
        expect(appliesAt('2026-11-24T15:30:00.000Z')).toBe(false);
    });

    it('shows an up-to item offer as information but never applies it to the maximum', () => {
        const result = calculateBestCombinations(input([
            offer('seveneleven-wine', {
                title: '세븐일레븐 최대 40% 할인',
                action: { type: 'PERCENT', value: 40, valueSemantics: 'UP_TO' },
                condition: {
                    amountBasis: 'ELIGIBLE_ITEM_AMOUNT',
                    applicabilityScope: 'CATEGORY',
                    itemSpecific: true,
                    eligibleItemSummary: '와인/샴페인 행사 대상 상품',
                },
            }),
        ], { eligibleItemAmount: 20_000 }));

        expect(result.itemSpecificOffers).toEqual([]);
        expect(result.informationalOffers[0]).toMatchObject({
            id: 'seveneleven-wine',
            valueSemantics: 'UP_TO',
            calculationMode: 'INFORMATION_ONLY',
            actionValue: 40,
            scope: 'CATEGORY',
        });
        expect(result.combinations.flatMap(item => item.steps).some(step =>
            step.promotionId === 'seveneleven-wine'
        )).toBe(false);
    });

    it('shows a phone-observed GoodDeal rate with its sighting time and hides it after a week', () => {
        const goodDeal = offer('promotion-auto-gooddeal', {
            providerId: 'kakaopay-gooddeal',
            layer: 'PAY',
            title: '테스트 브랜드 20% 할인',
            channels: ['OFFLINE'],
            action: { type: 'PERCENT', value: 20 },
            condition: {
                amountBasis: 'REMAINING_AMOUNT',
                applicabilityScope: 'STORE_WIDE',
                calculationMode: 'INFORMATION_ONLY',
            },
            compatibility: { requiredPayProviderIds: ['kakaopay-gooddeal'] },
            collectedAt: '2026-07-20T23:00:00.000Z',
        });
        const fresh = calculateBestCombinations(input([goodDeal]));
        const stale = calculateBestCombinations(input([goodDeal], {
            now: new Date('2026-07-28T00:00:00.000Z'),
        }));

        expect(fresh.informationalOffers).toEqual([expect.objectContaining({
            id: 'promotion-auto-gooddeal',
            providerName: '카카오페이 굿딜',
            observedAt: '2026-07-20T23:00:00.000Z',
        })]);
        expect(fresh.combinations.flatMap(item => item.steps).some(step =>
            step.promotionId === 'promotion-auto-gooddeal'
        )).toBe(false);
        expect(stale.informationalOffers).toEqual([]);
    });

    it('counts a phone-observed GoodDeal rate by default and shows its limit as a note', () => {
        const goodDeal = offer('promotion-auto-gooddeal', {
            providerId: 'kakaopay-gooddeal',
            layer: 'PAY',
            title: '테스트 브랜드 5% 할인',
            channels: ['OFFLINE'],
            action: { type: 'PERCENT', value: 5, maxBenefit: 25_000 },
            condition: {
                amountBasis: 'REMAINING_AMOUNT',
                applicabilityScope: 'STORE_WIDE',
                calculationMode: 'CALCULABLE',
                requiredNote: '굿딜 한도 확인',
            },
            compatibility: { requiredPayProviderIds: ['kakaopay-gooddeal'] },
            certainty: 'CONFIRMED',
            collectedAt: '2026-07-23T23:00:00.000Z',
        });

        const result = calculateBestCombinations(input([goodDeal], {
            amount: 1_000_000,
            rules: [],
        }));
        const step = result.combinations.flatMap(item => item.steps)
            .find(item => item.promotionId === 'promotion-auto-gooddeal');

        expect(step).toMatchObject({
            certainty: 'CONFIRMED',
            benefitAmount: 25_000,
            note: '굿딜 한도 확인',
            observedAt: '2026-07-23T23:00:00.000Z',
        });
        expect(step?.warning).toBeUndefined();
        expect(step?.requiresConfirmation).toBeUndefined();
        expect(result.informationalOffers).toEqual([]);
        expect(result.combinations[0]).toMatchObject({
            payProviderId: 'kakaopay-gooddeal',
            confirmedValue: 25_000,
            requiredChecks: [],
        });
    });

    it('buys a GoodDeal voucher from the account, without a card or its store benefit', () => {
        const goodDeal = offer('promotion-auto-gooddeal', {
            providerId: 'kakaopay-gooddeal',
            layer: 'PAY',
            channels: ['OFFLINE'],
            action: { type: 'PERCENT', value: 3, maxBenefit: 15_000 },
            condition: { amountBasis: 'REMAINING_AMOUNT', calculationMode: 'CALCULABLE' },
            compatibility: { requiredPayProviderIds: ['kakaopay-gooddeal'] },
            collectedAt: '2026-07-23T23:00:00.000Z',
        });

        const result = calculateBestCombinations(input([goodDeal], {
            profile: { ...profile, moneyEnabled: false },
        }));
        const goodDealRoutes = result.combinations.filter(item => (
            item.payProviderId === 'kakaopay-gooddeal'
        ));

        expect(goodDealRoutes).toHaveLength(1);
        expect(goodDealRoutes[0]).toMatchObject({ fundingType: 'MONEY', confirmedValue: 600 });
        expect(goodDealRoutes[0].cardId).toBeUndefined();
        expect(goodDealRoutes[0].steps.some(step => step.layer === 'PAYMENT_METHOD')).toBe(false);
        expect(goodDealRoutes[0].performanceContribution).toBeUndefined();
    });

    it('offers no GoodDeal route without a GoodDeal discount for the brand', () => {
        const result = calculateBestCombinations(input([]));

        expect(result.combinations.some(item => item.payProviderId === 'kakaopay-gooddeal'))
            .toBe(false);
    });

    it('keeps lottery information out and applies user-confirmable eligibility only after confirmation', () => {
        const lottery = offer('lottery', {
            providerId: 'naverpay',
            layer: 'POST_REWARD',
            action: { type: 'FLAT', value: 12_000 },
            condition: {
                amountBasis: 'REMAINING_AMOUNT',
                applicabilityScope: 'CUSTOMER_TARGETED',
                calculationMode: 'INFORMATION_ONLY',
                requiredNote: '추첨형 혜택',
            },
        });
        const teenager = offer('teenager', {
            providerId: 'naverpay',
            layer: 'POST_REWARD',
            action: { type: 'FLAT', value: 2_000 },
            condition: {
                amountBasis: 'REMAINING_AMOUNT',
                applicabilityScope: 'CUSTOMER_TARGETED',
                calculationMode: 'CONDITIONAL',
                confirmationRequired: true,
                requiredNote: '10대 대상 여부 확인',
            },
            compatibility: { requiredPayProviderIds: ['naverpay'] },
        });
        const before = calculateBestCombinations(input([lottery, teenager]));
        const after = calculateBestCombinations(input([lottery, teenager], {
            confirmedConditionIds: ['teenager'],
        }));

        expect(before.informationalOffers[0].id).toBe('lottery');
        expect(before.combinations.flatMap(item => item.steps).some(step =>
            step.promotionId === 'lottery'
        )).toBe(false);
        expect(before.combinations.some(item => item.conditionalValue === 2_000)).toBe(true);
        expect(after.combinations.some(item => item.confirmedValue >= 2_000 &&
            item.steps.some(step => step.promotionId === 'teenager')
        )).toBe(true);
    });

    it('never includes unknown or customer-targeted offers in the fast headline maximum', () => {
        const result = calculateBestCombinations(input([
            offer('store-wide', {
                action: { type: 'FLAT', value: 1_000 },
                condition: {
                    amountBasis: 'ORIGINAL_AMOUNT',
                    applicabilityScope: 'STORE_WIDE',
                    headlineEligible: true,
                },
            }),
            offer('unknown', {
                action: { type: 'FLAT', value: 10_000 },
                condition: {
                    amountBasis: 'ORIGINAL_AMOUNT',
                    applicabilityScope: 'UNKNOWN',
                    headlineEligible: false,
                },
            }),
            offer('targeted', {
                action: { type: 'FLAT', value: 20_000 },
                condition: {
                    amountBasis: 'ORIGINAL_AMOUNT',
                    applicabilityScope: 'CUSTOMER_TARGETED',
                    headlineEligible: false,
                },
            }),
        ]));

        expect(result.combinations[0].steps.some(step => step.promotionId === 'store-wide')).toBe(true);
        expect(result.combinations.flatMap(item => item.steps).some(step =>
            step.promotionId === 'unknown' || step.promotionId === 'targeted'
        )).toBe(false);
    });

    it('applies a card benefit only to a Gooddeal gift certificate residual', () => {
        const gooddeal = offer('gooddeal', {
            providerId: 'kakaopay-gooddeal',
            layer: 'PAY',
            action: { type: 'GIFT_CERTIFICATE', value: 9_000, faceValue: 10_000 },
            compatibility: {
                requiredPayProviderIds: ['kakaopay-gooddeal'],
                allowedFundingTypes: ['CARD', 'MONEY', 'POINTS', 'GIFT_CERTIFICATE'],
                allowResidualPayment: true,
            },
        });
        const result = calculateBestCombinations(input([gooddeal], {
            amount: 15_000,
            routeVerifications: [{
                brandId: 'brand-1',
                payProviderId: 'kakaopay-gooddeal',
                cardCompany: '테스트카드',
                channel: 'OFFLINE',
                cardBenefitEligible: true,
                certainty: 'CONFIRMED',
                evidenceUrl: 'https://example.com/evidence',
                verifiedAt: '2026-07-23T00:00:00.000Z',
            }],
        }));
        const gooddealCard = result.combinations.find(combination =>
            combination.payProviderId === 'kakaopay-gooddeal' &&
            combination.fundingType === 'CARD' &&
            combination.steps.some(step => step.promotionId === 'gooddeal')
        );

        expect(gooddealCard?.confirmedValue).toBe(1_250);
        expect(gooddealCard?.payableAmount).toBe(13_750);
        expect(gooddealCard?.steps.at(-1)?.benefitAmount).toBe(250);
    });

    it('ranks a smaller confirmed benefit above a larger conditional benefit', () => {
        const result = calculateBestCombinations(input([
            offer('confirmed', { action: { type: 'FLAT', value: 1_000 } }),
            offer('conditional', {
                providerId: 'naverpay',
                layer: 'PAY',
                action: { type: 'FLAT', value: 5_000 },
                condition: {
                    amountBasis: 'REMAINING_AMOUNT',
                    requiresEnrollment: true,
                },
                compatibility: { requiredPayProviderIds: ['naverpay'] },
            }),
        ]));

        expect(result.combinations[0].confirmedValue).toBeGreaterThanOrEqual(1_000);
        expect(result.combinations[0].steps.some(step => step.promotionId === 'confirmed')).toBe(true);
    });

    it('evaluates a pay minimum spend after the preceding discount', () => {
        const result = calculateBestCombinations(input([
            offer('telecom', {}),
            offer('npay-threshold', {
                providerId: 'naverpay',
                layer: 'PAY',
                action: { type: 'FLAT', value: 2_000 },
                condition: {
                    amountBasis: 'REMAINING_AMOUNT',
                    minSpend: 19_000,
                },
                compatibility: { requiredPayProviderIds: ['naverpay'] },
            }),
        ]));
        const stacked = result.combinations.find(combination =>
            combination.steps.some(step => step.promotionId === 'telecom') &&
            combination.steps.some(step => step.promotionId === 'npay-threshold')
        );

        expect(stacked).toBeUndefined();
    });

    it('treats a flat post reward as later value instead of an immediate discount', () => {
        const result = calculateBestCombinations(input([
            offer('npay-flat-reward', {
                providerId: 'naverpay',
                layer: 'POST_REWARD',
                action: { type: 'FLAT', value: 3_000 },
                compatibility: {
                    requiredPayProviderIds: ['naverpay'],
                    allowedFundingTypes: ['MONEY'],
                },
            }),
        ]));
        const combination = result.combinations.find(item =>
            item.payProviderId === 'naverpay' &&
            item.fundingType === 'MONEY' &&
            item.steps.some(step => step.promotionId === 'npay-flat-reward')
        );

        expect(combination?.laterReward).toBe(3_000);
        expect(combination?.immediateDiscount).toBe(0);
        expect(combination?.payableAmount).toBe(20_000);
    });

    it('matches telecom tiers without requiring exact letter casing', () => {
        const result = calculateBestCombinations(input([
            offer('vip-only', {
                condition: { telecomTiers: ['VIP'] },
            }),
        ], {
            profile: {
                ...profile,
                telecomMemberships: [{
                    providerId: 'skt',
                    tier: 'vip',
                    mode: 'DISCOUNT',
                }],
            },
        }));

        expect(result.combinations.some(combination =>
            combination.steps.some(step => step.promotionId === 'vip-only')
        )).toBe(true);
    });

    it('requires an SKT benefit mode and applies only the selected mode', () => {
        const discount = offer('skt-discount', {
            condition: { telecomModes: ['DISCOUNT'] },
        });
        const points = offer('skt-points', {
            layer: 'POST_REWARD',
            action: { type: 'POINTS', value: 10 },
            condition: { telecomModes: ['POINTS'] },
        });
        const withoutMode = calculateBestCombinations(input([discount, points], {
            profile: {
                ...profile,
                telecomMemberships: [{ providerId: 'skt', tier: 'VIP' }],
            },
        }));
        const pointsMode = calculateBestCombinations(input([discount, points], {
            profile: {
                ...profile,
                telecomMemberships: [{
                    providerId: 'skt',
                    tier: 'VIP',
                    mode: 'POINTS',
                }],
            },
        }));

        expect(withoutMode.combinations.flatMap(item => item.steps).some(step => (
            step.promotionId === discount.id || step.promotionId === points.id
        ))).toBe(false);
        expect(pointsMode.combinations.some(item => item.steps.some(step => (
            step.promotionId === points.id
        )))).toBe(true);
        expect(pointsMode.combinations.flatMap(item => item.steps).some(step => (
            step.promotionId === discount.id
        ))).toBe(false);
    });

    it('calculates per-thousand benefits only from complete 1,000 won units', () => {
        const perThousand = offer('per-thousand', {
            action: { type: 'PERCENT', value: 10, unitAmount: 1_000 },
        });
        const benefitAt = (amount: number) => calculateBestCombinations(input(
            [perThousand],
            { amount },
        )).combinations.flatMap(item => item.steps).find(step => (
            step.promotionId === perThousand.id
        ))?.benefitAmount ?? 0;

        expect(benefitAt(999)).toBe(0);
        expect(benefitAt(1_000)).toBe(100);
        expect(benefitAt(1_999)).toBe(100);
        expect(benefitAt(2_000)).toBe(200);
    });

    it('shares selected limits across SKT discount and points variants', () => {
        const usageGroupId = 'telecom:skt:brand:cu';
        const discount = offer('cu-discount', {
            usageGroupId,
            limitConfig: { dailyCount: 1, sharedFields: ['dailyCount'] },
        });
        const available = calculateBestCombinations(input([discount]));
        const exhausted = calculateBestCombinations(input([discount], {
            promotionUsage: {
                [usageGroupId]: {
                    dailyCount: 1,
                    dailyAmount: 100,
                    monthlyCount: 1,
                    monthlyAmount: 100,
                    yearlyCount: 1,
                },
            },
        }));

        expect(available.combinations.flatMap(item => item.steps).find(step => (
            step.promotionId === discount.id
        ))).toMatchObject({ promotionUsageGroupId: usageGroupId });
        expect(exhausted.combinations.flatMap(item => item.steps).some(step => (
            step.promotionId === discount.id
        ))).toBe(false);
    });

    it('uses a T Universe offer only when the required product is subscribed', () => {
        const tUniverseOffer = offer('t-universe-offer', {
            providerId: 't-universe',
            condition: {
                requiredSubscriptionProducts: ['우주패스쇼핑'],
            },
        });
        const eligible = calculateBestCombinations(input([tUniverseOffer]));
        const ineligible = calculateBestCombinations(input([tUniverseOffer], {
            profile: {
                ...profile,
                subscriptions: [{
                    providerId: 't-universe',
                    productName: '다른 구독 상품',
                }],
            },
        }));

        expect(eligible.combinations.some(combination =>
            combination.steps.some(step => (
                step.promotionId === 't-universe-offer' &&
                step.providerName === 'T우주 · 우주패스 쇼핑'
            ))
        )).toBe(true);
        expect(ineligible.combinations.some(combination =>
            combination.steps.some(step => step.promotionId === 't-universe-offer')
        )).toBe(false);
    });

    it('caps a promotion at its remaining monthly amount limit', () => {
        const capped = offer('monthly-cap', {
            action: { type: 'FLAT', value: 2_000 },
            limitConfig: { monthlyAmount: 5_000 },
        });
        const result = calculateBestCombinations(input([capped], {
            promotionUsage: {
                'monthly-cap': {
                    dailyCount: 0,
                    monthlyCount: 1,
                    yearlyCount: 1,
                    monthlyAmount: 4_500,
                },
            },
        }));
        const applied = result.combinations.find(combination =>
            combination.steps.some(step => step.promotionId === 'monthly-cap')
        );

        expect(applied?.steps.find(step => step.promotionId === 'monthly-cap')?.benefitAmount)
            .toBe(500);

        const exhausted = calculateBestCombinations(input([capped], {
            promotionUsage: {
                'monthly-cap': {
                    dailyCount: 0,
                    monthlyCount: 1,
                    yearlyCount: 1,
                    monthlyAmount: 5_000,
                },
            },
        }));
        expect(exhausted.combinations.some(combination =>
            combination.steps.some(step => step.promotionId === 'monthly-cap')
        )).toBe(false);
    });

    it('caps a promotion at its remaining daily amount limit', () => {
        const capped = offer('daily-cap', {
            action: { type: 'PERCENT', value: 20 },
            limitConfig: { dailyAmount: 5_000, monthlyAmount: 30_000 },
        });
        const result = calculateBestCombinations(input([capped], {
            amount: 20_000,
            promotionUsage: {
                'daily-cap': {
                    dailyCount: 1,
                    dailyAmount: 4_500,
                    monthlyCount: 1,
                    yearlyCount: 1,
                    monthlyAmount: 4_500,
                },
            },
        }));
        const applied = result.combinations.find(combination =>
            combination.steps.some(step => step.promotionId === 'daily-cap')
        );

        expect(applied?.steps.find(step => step.promotionId === 'daily-cap')?.benefitAmount)
            .toBe(500);

        const exhausted = calculateBestCombinations(input([capped], {
            amount: 20_000,
            promotionUsage: {
                'daily-cap': {
                    dailyCount: 1,
                    dailyAmount: 5_000,
                    monthlyCount: 1,
                    yearlyCount: 1,
                    monthlyAmount: 5_000,
                },
            },
        }));
        expect(exhausted.combinations.some(combination =>
            combination.steps.some(step => step.promotionId === 'daily-cap')
        )).toBe(false);
    });
});
