'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Search, X } from 'lucide-react';
import clsx from 'clsx';
import { useAppStore } from '@/store/useAppStore';
import { useBenefitCatalog } from '@/hooks/useBenefitCatalog';
import { useBrandDiscoveryPreferences } from '@/hooks/useBrandDiscoveryPreferences';
import { PaymentAppButtons } from '@/components/payment/PaymentAppButtons';
import {
    getCurrentMonthInKst,
    getNextMonthInKst,
    getPreviousMonthInKst,
} from '@/lib/monthly-performance';
import type { BenefitCombination, Brand } from '@/types';
import { selectAvailableCards } from '@/utils/availableCards';
import { rankBenefitBrandSuggestions } from '@/utils/benefitBrandSuggestions';
import {
    isBrowsableBrand,
    orderPersonalBrands,
    rankBrands,
    searchAndRankBrands,
} from '@/utils/brandDiscovery';
import { calculateBestCombinations } from '@/utils/combination';
import { getCombinationMethodSummary, getFundingLabel } from '@/utils/combinationPresentation';
import { getPaymentAppActions, membershipPartnerProviderIds } from '@/utils/paymentAppLinks';
import { buildPromotionUsage } from '@/utils/promotionUsage';
import {
    BRACKET_PROBE_AMOUNTS,
    findAmountBrackets,
    formatBracketBenefit,
    formatBracketRange,
    getCombinationActionKey,
    isNoBenefitKey,
    pickSteadyCombination,
    type AmountBracket,
} from './amountBrackets';
import { BrandLogo } from './BrandLogo';
import type { BrandDesignProps } from './types';

const INITIAL_VISIBLE_COUNT = 20;
const MORE_VISIBLE_COUNT = 40;
const USUAL_AMOUNT = 10_000;
const MAX_PROBE_AMOUNT = BRACKET_PROBE_AMOUNTS[BRACKET_PROBE_AMOUNTS.length - 1];
const TIE_LOOKAHEAD = 100;

type Bracket = AmountBracket<BenefitCombination | undefined>;

const formatWon = (value: number) => `${value.toLocaleString()}원`;

const containsAmount = (bracket: Bracket, amount: number) => (
    amount >= bracket.from && (bracket.to === undefined || amount < bracket.to)
);

/** The lines of "pay like this": discounts to show first, then what pays. */
function getPaymentLines(combination: BenefitCombination) {
    const benefitSteps = combination.steps.filter(step => step.benefitAmount > 0);
    const fundingLabel = getFundingLabel(combination);
    const payName = combination.payProviderName?.trim();
    // "Npay 머니" already names the pay.
    const payIsFunding = Boolean(payName && fundingLabel.startsWith(`${payName} `));
    const lines = benefitSteps
        .filter(step => step.layer === 'DISCOUNT')
        .map(step => ({
            label: `${step.providerName} 먼저 보여 주기`,
            detail: step.title,
            benefit: step.benefitAmount,
        }));
    const paySteps = benefitSteps.filter(step => step.layer === 'PAY' || step.layer === 'POST_REWARD');
    const cardSteps = benefitSteps.filter(step => step.layer === 'PAYMENT_METHOD');
    const sum = (steps: typeof benefitSteps) => steps.reduce((total, step) => total + step.benefitAmount, 0);
    const titles = (steps: typeof benefitSteps) => steps.map(step => step.title).join(' · ');
    if (payName && !payIsFunding) {
        lines.push({
            label: `${payName}로 결제`,
            detail: titles(paySteps),
            benefit: sum(paySteps),
        });
    }
    const fundingSteps = payIsFunding ? [...paySteps, ...cardSteps] : cardSteps;
    lines.push({
        label: payName && !payIsFunding ? `${fundingLabel} 연결` : `${fundingLabel}로 결제`,
        detail: titles(fundingSteps),
        benefit: sum(fundingSteps),
    });
    return lines;
}

function BracketCard({
    bracket,
    rangeLabel,
    selected,
    exactCombination,
    exactAmount,
    membershipPartners,
    onSelect,
}: {
    bracket: Bracket;
    rangeLabel: string;
    selected: boolean;
    exactCombination?: BenefitCombination;
    exactAmount: number;
    membershipPartners: string[];
    onSelect: () => void;
}) {
    const noBenefit = isNoBenefitKey(bracket.key);
    const combination = (selected && exactCombination) || bracket.low;
    const benefitLabel = formatBracketBenefit(
        { amount: bracket.from, benefit: bracket.low?.confirmedValue ?? 0 },
        { amount: bracket.highAmount, benefit: bracket.high?.confirmedValue ?? 0 },
        { amount: bracket.midAmount, benefit: bracket.mid?.confirmedValue ?? 0 },
    );
    const onlyConditional = !noBenefit && benefitLabel === '혜택 없음';
    const conditional = Math.max(bracket.low?.conditionalValue ?? 0, bracket.high?.conditionalValue ?? 0);
    const showsExact = selected && exactCombination && exactAmount > 0;
    const appActions = combination && !noBenefit
        ? [
            ...getPaymentAppActions(combination, 'DISCOUNT', { membershipPartners }),
            ...getPaymentAppActions(combination, 'PAY'),
        ]
        : [];

    return (
        <div className={clsx(
            'rounded-[1.35rem] border bg-white transition-all',
            selected ? 'border-blue-500 shadow-md shadow-blue-100 ring-2 ring-blue-100' : 'border-slate-200',
            noBenefit && !selected && 'bg-slate-50',
        )}>
            <button
                type="button"
                onClick={onSelect}
                aria-expanded={selected}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
            >
                <div className="min-w-0 flex-1">
                    <p className={clsx(
                        'text-[12px] font-black',
                        selected ? 'text-blue-600' : 'text-slate-400',
                    )}>
                        {rangeLabel}
                    </p>
                    <p className={clsx(
                        'mt-0.5 break-keep text-[16px] font-black leading-snug tracking-[-0.02em]',
                        noBenefit ? 'text-slate-400' : 'text-slate-950',
                    )}>
                        {noBenefit || !combination ? '받을 혜택이 없어요' : getCombinationMethodSummary(combination)}
                    </p>
                </div>
                {!noBenefit && (
                    <div className="shrink-0 text-right">
                        <p className={clsx(
                            'font-black tracking-[-0.03em]',
                            onlyConditional && !showsExact ? 'text-[13px] text-amber-600' : 'text-[19px] text-blue-600',
                        )}>
                            {showsExact
                                ? `+${formatWon(exactCombination.confirmedValue)}`
                                : onlyConditional ? '조건 확인 필요' : benefitLabel}
                        </p>
                        {showsExact ? (
                            <p className="text-[10px] font-bold text-slate-400">{formatWon(exactAmount)} 결제</p>
                        ) : conditional > 0 && !onlyConditional && (
                            <p className="text-[10px] font-bold text-amber-600">조건 맞으면 더</p>
                        )}
                    </div>
                )}
            </button>

            {selected && combination && !noBenefit && (
                <div className="border-t border-slate-100 px-4 pb-4 pt-3">
                    <ol className="space-y-2.5">
                        {getPaymentLines(combination).map((line, index) => (
                            <li key={`${line.label}-${index}`} className="flex items-start gap-2.5">
                                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-950 text-[10px] font-black text-white">
                                    {index + 1}
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className="text-[13px] font-black text-slate-900">{line.label}</p>
                                    {line.detail && (
                                        <p className="mt-0.5 text-[11px] font-semibold leading-snug text-slate-500">
                                            {line.detail}
                                        </p>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ol>
                    {combination.requiredChecks.length > 0 && (
                        <ul className="mt-3 space-y-1 rounded-xl bg-amber-50 px-3 py-2">
                            {combination.requiredChecks.map(check => (
                                <li key={check} className="text-[11px] font-bold leading-snug text-amber-800">
                                    {check}
                                </li>
                            ))}
                        </ul>
                    )}
                    <PaymentAppButtons actions={appActions} />
                </div>
            )}
        </div>
    );
}

/**
 * Answer first: tapping a brand shows what to pay with for each amount range at once, so the
 * amount is only typed when the exact won value matters.
 */
export function AnswerFirstDesign({ onSelectBrand }: Pick<BrandDesignProps, 'onSelectBrand'>) {
    const {
        userId,
        brands: serverBrands,
        cards: serverCards,
        rules: serverRules,
        categories: serverCategories,
        history,
        performances,
        benefitProfile,
        workspacePreferences,
    } = useAppStore();
    const { snapshot: catalog, isLoading: isCatalogLoading } = useBenefitCatalog();
    const { favoriteBrandIds } = useBrandDiscoveryPreferences(userId);
    const [period] = useState(() => {
        const referenceDate = new Date();
        return {
            performanceMonth: getPreviousMonthInKst(referenceDate),
            benefitMonth: getCurrentMonthInKst(referenceDate),
            nextBenefitMonth: getNextMonthInKst(referenceDate),
        };
    });
    const [searchQuery, setSearchQuery] = useState('');
    const [categoryId, setCategoryId] = useState('');
    const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_COUNT);
    const [selectedBrand, setSelectedBrand] = useState<Brand | null>(null);
    const [selectedBracketIndex, setSelectedBracketIndex] = useState<number>();
    const [exactAmount, setExactAmount] = useState(0);

    const categories = useMemo(
        () => catalog
            ? [...catalog.categories, ...serverCategories.filter(category => category.userId)]
            : serverCategories,
        [catalog, serverCategories]
    );
    const brands = useMemo(
        () => catalog ? [...catalog.brands, ...serverBrands.filter(brand => brand.userId)] : serverBrands,
        [catalog, serverBrands]
    );
    const cards = useMemo(
        () => catalog ? [...catalog.cards, ...serverCards.filter(card => card.userId)] : serverCards,
        [catalog, serverCards]
    );
    const rules = useMemo(
        () => catalog ? [...catalog.rules, ...serverRules.filter(rule => rule.userId)] : serverRules,
        [catalog, serverRules]
    );
    const recommendationCards = useMemo(
        () => selectAvailableCards({
            cards,
            performances,
            history,
            selectedSystemCardIds: workspacePreferences.selectedSystemCardIds,
        }),
        [cards, history, performances, workspacePreferences.selectedSystemCardIds]
    );
    const currentPerformances = useMemo(
        () => performances.filter(item => item.performanceMonth === period.performanceMonth),
        [performances, period.performanceMonth]
    );
    const promotionUsage = useMemo(() => buildPromotionUsage(history), [history]);

    // Same idle pass as the home: which brands have a benefit for this user now.
    const [benefitBrandIds, setBenefitBrandIds] = useState<string[]>([]);
    useEffect(() => {
        if (!catalog) return;
        const handle = window.setTimeout(() => {
            setBenefitBrandIds(rankBenefitBrandSuggestions({
                brands,
                cards: recommendationCards,
                rules,
                history,
                performances: currentPerformances,
                promotions: catalog.promotions,
                providers: catalog.providers,
                profile: benefitProfile,
                routeVerifications: catalog.routeVerifications,
                promotionUsage,
                performanceBenefitMonth: period.nextBenefitMonth,
                isOnline: false,
                limit: Number.POSITIVE_INFINITY,
            }).suggestions.map(item => item.brand.id));
        }, 300);
        return () => window.clearTimeout(handle);
    }, [benefitProfile, brands, catalog, currentPerformances, history, period.nextBenefitMonth,
        promotionUsage, recommendationCards, rules]);
    const benefitBrandIdSet = useMemo(() => new Set(benefitBrandIds), [benefitBrandIds]);

    const rankedBrands = useMemo(
        () => rankBrands(brands, history, favoriteBrandIds),
        [brands, favoriteBrandIds, history]
    );
    const homeBrands = useMemo(
        () => orderPersonalBrands(rankedBrands.filter(item => isBrowsableBrand(item)), benefitBrandIds),
        [benefitBrandIds, rankedBrands]
    );
    const populatedCategories = useMemo(() => {
        const used = new Set(homeBrands.map(item => item.brand.categoryId));
        return categories.filter(category => used.has(category.id));
    }, [categories, homeBrands]);
    const isSearching = searchQuery.trim().length > 0;
    const sourceBrands = useMemo(() => {
        if (isSearching) return searchAndRankBrands(rankedBrands, searchQuery);
        return categoryId
            ? homeBrands.filter(item => item.brand.categoryId === categoryId)
            : homeBrands;
    }, [categoryId, homeBrands, isSearching, rankedBrands, searchQuery]);
    const visibleBrands = sourceBrands.slice(0, isSearching ? MORE_VISIBLE_COUNT : visibleLimit);

    const evaluate = useMemo(() => {
        if (!catalog || !selectedBrand) return undefined;
        const brandCategoryById = new Map(catalog.brands.map(brand => [brand.id, brand.categoryId]));
        const cache = new Map<number, BenefitCombination[]>();
        const combinationsAt = (amount: number) => {
            const cached = cache.get(amount);
            if (cached) return cached;
            const combinations = calculateBestCombinations({
                amount,
                isOnline: false,
                confirmedConditionIds: [],
                priority: 'BENEFIT',
                target: { kind: 'BRAND', brand: selectedBrand },
                cards: recommendationCards,
                rules,
                history,
                performances: currentPerformances,
                performanceBenefitMonth: period.nextBenefitMonth,
                promotions: catalog.promotions,
                providers: catalog.providers,
                profile: benefitProfile,
                routeVerifications: catalog.routeVerifications,
                brandCategoryById,
                promotionUsage,
            }).combinations;
            cache.set(amount, combinations);
            return combinations;
        };
        return (amount: number) => {
            const combinations = combinationsAt(amount);
            const best = combinations[0];
            const hasTie = Boolean(best && combinations[1]?.confirmedValue === best.confirmedValue);
            return hasTie
                ? pickSteadyCombination(combinations, combinationsAt(amount + TIE_LOOKAHEAD)[0])
                : best;
        };
    }, [benefitProfile, catalog, currentPerformances, history, period.nextBenefitMonth,
        promotionUsage, recommendationCards, rules, selectedBrand]);
    const brackets = useMemo(
        () => evaluate ? findAmountBrackets(evaluate, getCombinationActionKey) : [],
        [evaluate]
    );
    const exactCombination = useMemo(
        () => evaluate && exactAmount > 0 ? evaluate(exactAmount) : undefined,
        [evaluate, exactAmount]
    );
    // Opens on the range of the last payment here, or of a usual small payment.
    const usualAmount = useMemo(() => {
        if (!selectedBrand) return USUAL_AMOUNT;
        const last = [...history]
            .filter(item => (item.paymentTarget?.kind === 'BRAND'
                ? item.paymentTarget.brandId
                : item.brandId) === selectedBrand.id)
            .sort((left, right) => right.date.localeCompare(left.date))[0];
        return last?.amount ?? USUAL_AMOUNT;
    }, [history, selectedBrand]);
    const focusAmount = exactAmount > 0 ? exactAmount : usualAmount;
    const defaultBracketIndex = Math.max(0, brackets.findIndex(bracket => containsAmount(bracket, focusAmount)));
    const activeBracketIndex = exactAmount > 0
        ? defaultBracketIndex
        : selectedBracketIndex ?? defaultBracketIndex;
    const hasAnyBenefit = brackets.some(bracket => !isNoBenefitKey(bracket.key));
    const membershipPartners = useMemo(() => membershipPartnerProviderIds(
        catalog?.promotions ?? [],
        selectedBrand?.id,
        benefitProfile.telecomMemberships,
    ), [benefitProfile.telecomMemberships, catalog, selectedBrand]);

    const selectBrand = (brand: Brand) => {
        setSelectedBrand(brand);
        setSelectedBracketIndex(undefined);
        setExactAmount(0);
        onSelectBrand(brand);
    };

    if (selectedBrand) {
        return (
            <div className="bg-[#f7f8fa] px-3 pb-6 pt-3">
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-label="브랜드 다시 고르기"
                        onClick={() => setSelectedBrand(null)}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-white"
                    >
                        <ChevronLeft className="h-5 w-5" />
                    </button>
                    <BrandLogo
                        brand={selectedBrand}
                        className="h-10 w-10 shrink-0 rounded-xl bg-white ring-1 ring-inset ring-slate-200"
                        imageClassName="p-0.5"
                    />
                    <h2 className="min-w-0 truncate text-[20px] font-black tracking-[-0.04em] text-slate-950">
                        {selectedBrand.name}
                    </h2>
                </div>

                {recommendationCards.length === 0 ? (
                    <div className="mt-4 rounded-[1.35rem] border border-slate-200 bg-white px-4 py-6 text-center">
                        <p className="text-sm font-black text-slate-700">등록한 카드가 없어요</p>
                        <Link href="/settings" className="mt-2 inline-block text-xs font-black text-blue-600">
                            설정에서 카드 고르기
                        </Link>
                    </div>
                ) : !evaluate ? (
                    <p className="mt-6 text-center text-xs font-bold text-slate-400">
                        {isCatalogLoading ? '혜택 정보를 불러오는 중...' : '혜택 정보를 불러오지 못했어요'}
                    </p>
                ) : (
                    <>
                        <div className="mt-3 space-y-2">
                            {hasAnyBenefit ? brackets.map((bracket, index) => (
                                <BracketCard
                                    key={`${bracket.from}-${bracket.key}`}
                                    bracket={bracket}
                                    rangeLabel={formatBracketRange(bracket, index === 0)}
                                    selected={index === activeBracketIndex}
                                    exactCombination={index === activeBracketIndex ? exactCombination : undefined}
                                    exactAmount={exactAmount}
                                    membershipPartners={membershipPartners}
                                    onSelect={() => {
                                        setExactAmount(0);
                                        setSelectedBracketIndex(index);
                                    }}
                                />
                            )) : (
                                <div className="rounded-[1.35rem] border border-slate-200 bg-white px-4 py-6 text-center">
                                    <p className="text-sm font-black text-slate-700">
                                        여기서는 받을 혜택이 없어요
                                    </p>
                                    <p className="mt-1 text-[11px] font-semibold text-slate-400">
                                        평소 쓰는 카드로 결제하세요
                                    </p>
                                </div>
                            )}
                        </div>

                        <label className="mt-4 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5">
                            <span className="shrink-0 text-[12px] font-black text-slate-500">
                                정확한 금액으로 보기
                            </span>
                            <input
                                value={exactAmount ? exactAmount.toLocaleString() : ''}
                                onChange={event => {
                                    const value = event.target.value.replace(/\D/g, '').slice(0, 9);
                                    setExactAmount(value ? Number(value) : 0);
                                }}
                                inputMode="numeric"
                                placeholder="0"
                                aria-label="결제 금액"
                                className="min-w-0 flex-1 bg-transparent text-right text-[18px] font-black text-slate-900 outline-none placeholder:text-slate-300"
                            />
                            <span className="text-[13px] font-black text-slate-400">원</span>
                        </label>
                        {brackets.length > 1 && (
                            <p className="mt-2 px-1 text-[10px] font-semibold text-slate-400">
                                {formatWon(MAX_PROBE_AMOUNT)}까지 확인한 구간이에요.
                            </p>
                        )}
                    </>
                )}
            </div>
        );
    }

    return (
        <div className="bg-[#f7f8fa] px-3 pb-5 pt-3">
            <label className="relative block">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                    value={searchQuery}
                    onChange={event => setSearchQuery(event.target.value)}
                    placeholder="어디에서 결제하나요?"
                    aria-label="브랜드 검색"
                    autoComplete="off"
                    enterKeyHint="search"
                    className="h-11 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-11 text-[14px] font-bold text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                />
                {searchQuery && (
                    <button
                        type="button"
                        aria-label="검색어 지우기"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-0.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl text-slate-400"
                    >
                        <X className="h-4 w-4" />
                    </button>
                )}
            </label>

            {!isSearching && (
                <div className="-mx-3 mt-2 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <div role="tablist" aria-label="브랜드 범위" className="flex w-max gap-1.5">
                        {[{ id: '', name: '내 순서' }, ...populatedCategories].map(category => (
                            <button
                                key={category.id}
                                type="button"
                                role="tab"
                                aria-selected={categoryId === category.id}
                                onClick={() => {
                                    setCategoryId(category.id);
                                    setVisibleLimit(INITIAL_VISIBLE_COUNT);
                                }}
                                className={clsx(
                                    'h-8 rounded-full border px-3 text-[12px] font-black transition-colors',
                                    categoryId === category.id
                                        ? 'border-slate-950 bg-slate-950 text-white'
                                        : 'border-slate-200 bg-white text-slate-500'
                                )}
                            >
                                {category.name}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {visibleBrands.length > 0 ? (
                <div className="mt-3 grid grid-cols-4 gap-1.5">
                    {visibleBrands.map((item, index) => (
                        <button
                            key={item.brand.id}
                            type="button"
                            title={item.brand.name}
                            onClick={() => selectBrand(item.brand)}
                            className="relative flex min-h-[86px] min-w-0 flex-col items-center rounded-2xl border border-slate-200 bg-white px-1 pb-1.5 pt-2.5 transition active:scale-[0.96]"
                        >
                            {benefitBrandIdSet.has(item.brand.id) && (
                                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-blue-500" aria-label="혜택 있음" />
                            )}
                            <BrandLogo
                                brand={item.brand}
                                loading={index < 16 ? 'eager' : 'lazy'}
                                className="h-10 w-10 rounded-xl bg-white ring-1 ring-inset ring-slate-200"
                                imageClassName="p-0.5"
                            />
                            <span className="mt-1.5 line-clamp-2 w-full break-keep text-[12px] font-black leading-[1.2] tracking-[-0.02em] text-slate-900 [overflow-wrap:anywhere]">
                                {item.brand.name}
                            </span>
                        </button>
                    ))}
                </div>
            ) : (
                <p className="mt-6 text-center text-xs font-bold text-slate-400">일치하는 브랜드가 없어요</p>
            )}

            {!isSearching && visibleBrands.length < sourceBrands.length && (
                <button
                    type="button"
                    onClick={() => setVisibleLimit(current => current + MORE_VISIBLE_COUNT)}
                    className="mt-2 flex min-h-11 w-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-[12px] font-black text-slate-600"
                >
                    브랜드 더 보기
                </button>
            )}
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[10px] font-semibold text-slate-400">
                <span className="h-2 w-2 rounded-full bg-blue-500" />
                지금 내 카드·멤버십으로 혜택이 있는 곳
            </p>
        </div>
    );
}
