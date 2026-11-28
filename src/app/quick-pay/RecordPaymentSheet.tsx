'use client';

import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { NumericKeypad } from '@/components/ui/NumericKeypad';
import { getFundingLabel } from '@/utils/combinationPresentation';
import type { BenefitCombination } from '@/types';
import { findOpenedCombination, getConfirmableSteps, pickRecordedCombination } from './recordCombination';

const MAX_AMOUNT_DIGITS = 8;

const won = (value: number) => `${value.toLocaleString('ko-KR')}원`;

/**
 * Asks how much was paid after a bracket's payment, and records it with the benefit worked out
 * for that amount on the route the user took.
 */
export function RecordPaymentSheet({
    brandName,
    hint,
    opened,
    calculate,
    onRecord,
    onClose,
}: {
    brandName: string;
    /** Which recommendation the payment followed. */
    hint: string;
    /** The combination shown in the bracket the user paid from. */
    opened: BenefitCombination | undefined;
    calculate: (amount: number, confirmedConditionIds: ReadonlySet<string>) => BenefitCombination[];
    onRecord: (
        combination: BenefitCombination,
        amount: number,
        confirmedConditionIds: ReadonlySet<string>,
    ) => Promise<boolean>;
    onClose: () => void;
}) {
    const [digits, setDigits] = useState('');
    const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
    const [saving, setSaving] = useState(false);
    const amount = Number(digits || 0);

    const combinations = useMemo(
        () => (amount > 0 ? calculate(amount, confirmed) : []),
        [amount, calculate, confirmed],
    );
    // Conditions come from the route the user took, so unchecking one still shows it.
    const conditions = getConfirmableSteps(findOpenedCombination(combinations, opened));
    const recorded = pickRecordedCombination(combinations, opened);
    const routeLabel = recorded
        ? [recorded.payProviderName, getFundingLabel(recorded)].filter(Boolean).join(' · ')
        : '';

    const toggle = (conditionId: string) => setConfirmed(current => {
        const next = new Set(current);
        if (next.has(conditionId)) next.delete(conditionId);
        else next.add(conditionId);
        return next;
    });

    const submit = async () => {
        if (!recorded || saving) return;
        setSaving(true);
        try {
            if (await onRecord(recorded, amount, confirmed)) onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/40" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="record-payment-title"
                onClick={event => event.stopPropagation()}
                className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 shadow-2xl"
            >
                <h2 id="record-payment-title" className="text-lg font-extrabold tracking-tight text-slate-950">
                    {brandName}에서 얼마 쓰셨어요?
                </h2>
                <p className="mt-1 font-system text-xs font-medium text-slate-600">{hint}</p>

                <output
                    aria-label="결제 금액"
                    className="mt-4 flex items-baseline justify-end gap-1 rounded-2xl bg-slate-100 px-4 py-3 tabular-nums"
                >
                    <span className={clsx('text-3xl font-black tracking-tight', amount > 0 ? 'text-slate-950' : 'text-slate-400')}>
                        {amount.toLocaleString('ko-KR')}
                    </span>
                    <span className="text-base font-bold text-slate-600">원</span>
                </output>

                <div className="mt-3 min-h-12 font-system text-sm" aria-live="polite">
                    {amount > 0 && recorded && <p className="font-semibold text-slate-900">
                        {routeLabel} · <span className="text-rose-700">혜택 {won(recorded.confirmedValue)}</span>
                    </p>}
                    {amount > 0 && !recorded && <p className="font-semibold text-amber-900">이 금액으로는 기록할 수 있는 결제 방법이 없어요.</p>}
                </div>

                {amount > 0 && conditions.length > 0 && (
                    <fieldset className="mt-1 space-y-2">
                        <legend className="mb-2 font-system text-xs font-semibold text-slate-600">충족한 조건만 혜택에 넣어요</legend>
                        {conditions.map(step => {
                            const on = confirmed.has(step.conditionId);
                            return (
                                <button
                                    key={step.conditionId}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => toggle(step.conditionId)}
                                    className={clsx(
                                        'flex min-h-11 w-full items-center gap-2 rounded-xl border px-3 text-left text-sm font-semibold',
                                        on ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-white text-slate-800',
                                    )}
                                >
                                    <span aria-hidden="true" className={clsx(
                                        'grid size-5 shrink-0 place-items-center rounded-md border',
                                        on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300',
                                    )}>
                                        {on && <Check size={14} strokeWidth={3} />}
                                    </span>
                                    <span className="min-w-0 flex-1">{step.title}</span>
                                    <span className="shrink-0 tabular-nums text-slate-600">+{won(step.benefitAmount)}</span>
                                </button>
                            );
                        })}
                    </fieldset>
                )}

                <NumericKeypad
                    className="px-0"
                    onValueChange={key => setDigits(current => (
                        (current + key).replace(/^0+/, '').slice(0, MAX_AMOUNT_DIGITS)
                    ))}
                    onDelete={() => setDigits(current => current.slice(0, -1))}
                />

                <div className="grid grid-cols-[1fr_auto] gap-2">
                    <button
                        type="button"
                        onClick={submit}
                        disabled={!recorded || saving}
                        className="min-h-14 rounded-2xl bg-slate-950 text-base font-extrabold text-white disabled:bg-slate-300"
                    >
                        {saving ? '기록 중' : '기록하기'}
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        className="min-h-14 rounded-2xl border border-slate-200 px-5 text-sm font-bold text-slate-700"
                    >
                        안 했어요
                    </button>
                </div>
            </div>
        </div>
    );
}
