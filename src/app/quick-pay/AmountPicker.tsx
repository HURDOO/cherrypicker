'use client';

import { useCallback, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { PaymentAppButtons } from '@/components/payment/PaymentAppButtons';
import { calculateBestCombinations, type CombinationEngineInput } from '@/utils/combination';
import { getFundingLabel } from '@/utils/combinationPresentation';
import { getPayChoiceActions, getPaymentAppActions, membershipPartnerProviderIds } from '@/utils/paymentAppLinks';
import { getOpenablePayIds } from '@/utils/paymentPreferences';
import { findAmountBrackets, formatBracketBenefit, formatBracketRange, getCombinationActionKey, pickSteadyCombination } from './amountBrackets';
import { usePaymentReturn, type PendingPayment } from './pendingPayment';
import { RecordPaymentSheet } from './RecordPaymentSheet';
import type { BenefitCombination } from '@/types';

const demoCards = ['shinhan_heyoung', 'kb_nori2_check_kbpay', 'kb_nori2_student', 'tossbank_check_offline'];
// Each example membership at a middle tier that the provider actually has.
const demoMemberships = { skt: 'GOLD', kt: 'GOLD', lguplus: 'VIP' } as const;
type DemoCarrier = keyof typeof demoMemberships;
const isDemoCarrier = (value: string): value is DemoCarrier => Object.hasOwn(demoMemberships, value);
type Input = Omit<CombinationEngineInput, 'amount'>;

function StepTitle({ number, title }: { number: number; title: string }) {
    return <h3 className="flex items-center gap-2 text-base font-extrabold">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-900 text-lg font-black leading-none text-white">{number}</span>
        {title}
    </h3>;
}

export function AmountPicker({ input, ownedCards, demo, month, onRecord }: {
    input: Input;
    ownedCards: Input['cards'];
    demo: boolean;
    month: string;
    /** Saves a payment made from a bracket. Resolves false when it was not saved. Absent in the demo. */
    onRecord?: (
        combination: BenefitCombination,
        amount: number,
        confirmedConditionIds: ReadonlySet<string>,
    ) => Promise<boolean>;
}) {
    const [selected, setSelected] = useState<number | null>(null);
    const [recordingFrom, setRecordingFrom] = useState<number | null>(null);
    const [carrier, setCarrier] = useState<DemoCarrier>('skt');
    const context = useMemo((): Input => {
        if (!demo) return { ...input, cards: ownedCards };
        const cards = input.cards.filter(card => demoCards.includes(card.id));
        return {
            ...input, cards, history: [], promotionUsage: {},
            performances: cards.map(card => ({ cardId: card.id, performanceMonth: month, amount: 300_000 })),
            profile: { ...input.profile, telecomMemberships: [{ providerId: carrier, tier: demoMemberships[carrier], mode: 'DISCOUNT' }],
                enabledPayProviderIds: ['naverpay', 'kakaopay', 'kakaopay-gooddeal'], subscriptions: [], moneyEnabled: true, pointsEnabled: false },
        };
    }, [carrier, demo, input, month, ownedCards]);
    const brackets = useMemo(() => {
        const at = (amount: number) => calculateBestCombinations({ ...context, amount }).combinations;
        return findAmountBrackets(amount => {
            const choices = at(amount);
            return choices.length > 1 && choices[0].confirmedValue === choices[1].confirmedValue
                ? pickSteadyCombination(choices, at(amount + 100)[0]) : choices[0];
        }, getCombinationActionKey);
    }, [context]);
    const brandId = context.target.kind === 'BRAND' ? context.target.brand.id : '';
    const canRecord = Boolean(onRecord) && !demo && brandId !== '';
    const { markOpened, clear } = usePaymentReturn(brandId, useCallback((payment: PendingPayment) => {
        if (canRecord) setRecordingFrom(payment.bracketFrom);
    }, [canRecord]));
    const calculateAt = useCallback((amount: number, confirmed: ReadonlySet<string>) => (
        calculateBestCombinations({ ...context, amount, confirmedConditionIds: [...confirmed] }).combinations
    ), [context]);
    const recordingIndex = recordingFrom === null ? -1 : brackets.findIndex(range => range.from === recordingFrom);
    const recordingRange = recordingIndex >= 0 ? brackets[recordingIndex] : undefined;
    const closeRecording = () => {
        clear();
        setRecordingFrom(null);
    };
    const onOpenApp = (from: number) => (canRecord ? () => markOpened(from) : undefined);
    const membershipPartners = context.isOnline ? [] : membershipPartnerProviderIds(context.promotions,
        context.target.kind === 'BRAND' ? context.target.brand.id : undefined, context.profile.telecomMemberships);
    const partner = membershipPartners.length > 0;
    return (
        <section className="px-3 pb-8">
            <h2 className="text-lg font-extrabold tracking-tight">{brackets.length === 1 ? '이렇게 결제하세요' : '결제 금액을 골라주세요'}</h2>
            <p className="mb-8 mt-1 font-system text-[11px] font-medium text-slate-600">{demo && <label>예시 지갑 · <select aria-label="예시 멤버십" value={carrier}
                onChange={event => { setCarrier(isDemoCarrier(event.target.value) ? event.target.value : 'skt'); setSelected(null); }} className="font-bold underline">
                <option value="skt">T멤버십</option><option value="kt">KT멤버십</option><option value="lguplus">U+멤버십</option></select> · </label>}1천 원~10만 원 기준 예상 추천</p>
            <div>
                {brackets.map((range, index) => {
                    const open = brackets.length === 1 || selected === index;
                    const result = range.low;
                    const discounts = result?.steps.filter(step => step.layer === 'DISCOUNT' && step.benefitAmount > 0) ?? [];
                    const firstAmount = index === 0 && range.to ? range.to : range.from;
                    const secondAmount = index > 0 ? range.to : undefined;
                    const qualifier = range.to ? '미만' : '이상';
                    const benefit = formatBracketBenefit(
                        { amount: range.from, benefit: range.low?.confirmedValue ?? 0 },
                        { amount: range.highAmount, benefit: range.high?.confirmedValue ?? 0 },
                        { amount: range.midAmount, benefit: range.mid?.confirmedValue ?? 0 },
                    );
                    const [baseBenefit, cap] = benefit.split(' · ');
                    const [rangeStart, rangeEnd] = baseBenefit.split('~');
                    const choices = result && !context.isOnline ? getPayChoiceActions(result, getOpenablePayIds(context.profile.enabledPayProviderIds)) : undefined;
                    const payOptions = [choices?.naverpay, choices?.kakaopay].filter(action => action !== undefined);
                    const payActions = result && !context.isOnline ? getPaymentAppActions(result, 'PAY', {
                        brandId: context.target.kind === 'BRAND' ? context.target.brand.id : undefined,
                    }) : [];
                    const hasKt = !context.isOnline && result?.steps.some(step => step.providerId === 'kt');
                    const showMembership = discounts.length > 0 || partner || Boolean(hasKt);
                    const hasBenefit = result && result.confirmedValue + result.conditionalValue > 0;
                    return (
                        <div key={range.from} className="relative">
                            {brackets.length > 1 && <>
                                <span aria-hidden="true" className={'absolute left-[9px] w-px bg-slate-300 ' +
                                    (index === 0 ? 'top-9 bottom-0' : index === brackets.length - 1 ? 'top-0 h-9' : 'inset-y-0')} />
                                <button type="button" aria-expanded={open} onClick={() => setSelected(open ? null : index)}
                                    className="group relative flex min-h-[72px] w-full cursor-pointer touch-manipulation items-center gap-1 min-[375px]:gap-2 rounded-xl py-2 pr-1 text-left hover:bg-rose-50/60 focus-visible:outline-2 focus-visible:outline-rose-600 active:bg-rose-100 motion-safe:transition-colors">
                                    <span aria-hidden="true" className="z-10 grid w-[19px] shrink-0 place-items-center">
                                        <span className={open ? 'size-3 rounded-full bg-rose-700 ring-4 ring-rose-100' : 'size-1.5 rounded-full bg-slate-400'} />
                                    </span>
                                    <span className={'min-w-0 flex-1 whitespace-nowrap tabular-nums ' + (open ? 'text-rose-700' : 'text-slate-950')}>
                                        <strong className="inline-flex items-baseline text-[clamp(19px,5.7vw,30px)] leading-tight tracking-[-0.045em]">
                                            {firstAmount.toLocaleString('ko-KR')}
                                            {secondAmount !== undefined ? <>
                                                <span aria-hidden="true" className="mx-[0.24em] self-center text-[0.64em] font-medium text-slate-400">~</span>
                                                <span className="sr-only">원 이상 </span>
                                                {secondAmount.toLocaleString('ko-KR')}
                                                <span className="ml-0.5 text-xs font-semibold tracking-normal text-slate-600">원</span>
                                                <span className="sr-only"> 미만</span>
                                            </> : <span className="ml-1 text-xs font-semibold tracking-normal text-slate-600">원 {qualifier}</span>}
                                        </strong>
                                    </span>
                                    {benefit !== '혜택 없음' && <span className="shrink-0 text-right tabular-nums text-slate-600">
                                        <span className="sr-only">예상 혜택 </span>
                                        <span className="block text-[clamp(14px,3.9vw,18px)] font-semibold tracking-tight">{rangeEnd ? rangeStart + '원~' : baseBenefit}</span>
                                        {cap && <span className="block text-xs">{cap}</span>}
                                    </span>}
                                    <span aria-hidden="true" className={'grid size-6 shrink-0 place-items-center rounded-full motion-safe:transition-transform motion-safe:group-active:scale-90 ' +
                                        (open ? 'bg-rose-700 text-white' : 'bg-rose-100 text-rose-800 group-hover:bg-rose-200')}>
                                        <ChevronRight size={17} strokeWidth={2.5} className={'motion-safe:transition-transform ' + (open ? '-rotate-90' : '')} />
                                    </span>
                                </button>
                            </>}
                            {open && <div className={'space-y-4 pb-5 ' + (brackets.length > 1 ? 'pl-8' : '')}>
                                {result && <>
                                    {showMembership && <div>
                                        <StepTitle number={1} title="멤버십 제시" />
                                        {discounts.filter(step => step.providerId !== 'skt').map(step => (
                                            <p key={step.id} className="mt-1 text-sm font-semibold">{step.providerName}</p>
                                        ))}
                                        {membershipPartners.some(providerId => !discounts.some(step => step.providerId === providerId)) &&
                                            <p className="mt-1 text-xs text-slate-600">대상 상품에 한해 할인·적립</p>}
                                        {!context.isOnline && <PaymentAppButtons preview actions={getPaymentAppActions(result, 'DISCOUNT', { membershipPartners })} onOpen={onOpenApp(range.from)} />}
                                    </div>}
                                    <div><StepTitle number={showMembership ? 2 : 1} title="결제" />
                                        <p className="mt-2 text-lg font-extrabold">{[result.payProviderName, getFundingLabel(result)].filter(Boolean).join(' · ')}</p>
                                        <PaymentAppButtons preview actions={payActions} onOpen={onOpenApp(range.from)} />
                                        {payOptions.length > 0 && <>
                                            <PaymentAppButtons preview actions={payOptions} onOpen={onOpenApp(range.from)} />
                                            <p className="mt-2 font-system text-[10px] text-slate-600">앱에서 연결 카드와 혜택 적용 여부를 확인하세요</p>
                                        </>}
                                    </div>
                                    {benefit !== '혜택 없음' && <p className="pt-2 text-sm font-extrabold text-slate-900"><span aria-hidden="true">▶ </span>예상 혜택 {benefit}</p>}
                                    {result.requiredChecks.map(check => <p key={check} className="text-sm text-amber-900">{check}</p>)}
                                </>}
                                {!hasBenefit && <p className="text-sm font-semibold">이 구간에서 확인된 혜택이 없어요.</p>}
                                {canRecord && <button type="button" onClick={() => setRecordingFrom(range.from)}
                                    className="min-h-12 w-full rounded-xl border border-slate-300 bg-white text-sm font-extrabold text-slate-800 active:bg-slate-100">
                                    결제했어요 · 기록하기
                                </button>}
                            </div>}
                        </div>
                    );
                })}
            </div>
            {recordingRange && onRecord && context.target.kind === 'BRAND' && <RecordPaymentSheet
                brandName={context.target.brand.name}
                hint={brackets.length === 1 ? '추천한 방법으로 결제했어요'
                    : `${formatBracketRange(recordingRange, recordingIndex === 0)} 구간을 보고 결제했어요`}
                opened={recordingRange.low}
                calculate={calculateAt}
                onRecord={onRecord}
                onClose={closeRecording}
            />}
        </section>
    );
}
