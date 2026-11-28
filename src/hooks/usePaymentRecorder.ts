'use client';

import { useCallback, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { apiClient } from '@/lib/api-client';
import { localWorkspaceClient } from '@/lib/local-workspace';
import { getCurrentMonthInKst } from '@/lib/monthly-performance';
import { toPaymentTargetSnapshot } from '@/utils/paymentTarget';
import type { BenefitCombination, Card, PaymentTarget, TransactionHistory } from '@/types';

export interface RecordPaymentInput {
    target: PaymentTarget;
    amount: number;
    eligibleItemAmount?: number;
    isOnline: boolean;
    combination: BenefitCombination;
    confirmedConditionIds: Iterable<string>;
}

export interface RecordedPayment {
    transaction: TransactionHistory;
    performanceBefore?: number;
    performanceAfter?: number;
}

/**
 * Saves a paid combination to the guest workspace or the account, and adds its card spend to
 * this month's performance. Throws with a user-facing message when it cannot be saved.
 */
export function usePaymentRecorder({
    cards,
    catalogVersion,
    onBrandRecorded,
}: {
    /** Every card the recommendation may name, so the guest record keeps its performance policy. */
    cards: Card[];
    catalogVersion: string | undefined;
    onBrandRecorded?: (brandId: string) => void;
}) {
    const storageMode = useAppStore(state => state.storageMode);
    const performances = useAppStore(state => state.performances);
    const addTransaction = useAppStore(state => state.addTransaction);
    const updatePerformance = useAppStore(state => state.updatePerformance);
    const [benefitMonth] = useState(() => getCurrentMonthInKst(new Date()));
    const inFlight = useRef(false);

    return useCallback(async (input: RecordPaymentInput): Promise<RecordedPayment | undefined> => {
        if (inFlight.current) return undefined;
        inFlight.current = true;
        try {
            const { combination, target } = input;
            const currentPerformance = combination.cardId
                ? performances.find(item => (
                    item.cardId === combination.cardId &&
                    item.performanceMonth === benefitMonth
                ))
                : undefined;
            const transaction = storageMode === 'guest'
                ? await localWorkspaceClient.createTransaction({
                    paymentTarget: toPaymentTargetSnapshot(target),
                    amount: input.amount,
                    ...(input.eligibleItemAmount !== undefined && {
                        eligibleItemAmount: input.eligibleItemAmount,
                    }),
                    combination,
                    ...(combination.cardId && {
                        card: cards.find(card => card.id === combination.cardId),
                    }),
                    catalogVersion: catalogVersion ?? 'unknown',
                })
                : target.kind === 'BRAND'
                    ? await apiClient.createCombinationTransaction({
                        brandId: target.brand.id,
                        amount: input.amount,
                        ...(input.eligibleItemAmount !== undefined && {
                            eligibleItemAmount: input.eligibleItemAmount,
                        }),
                        isOnline: input.isOnline,
                        confirmedConditionIds: [...input.confirmedConditionIds],
                        combinationId: combination.id,
                    })
                    : (() => {
                        throw new Error('일반 결제 기록은 기기 저장 모드에서 사용할 수 있습니다.');
                    })();
            addTransaction(transaction);
            if (transaction.cardId && transaction.performanceContributionAmount) {
                updatePerformance({
                    cardId: transaction.cardId,
                    performanceMonth: benefitMonth,
                    amount: (currentPerformance?.amount ?? 0) +
                        transaction.performanceContributionAmount,
                    ...(currentPerformance?.targetAmount !== undefined && {
                        targetAmount: currentPerformance.targetAmount,
                    }),
                });
            }
            if (target.kind === 'BRAND') onBrandRecorded?.(target.brand.id);
            const performanceBefore = currentPerformance?.amount ?? 0;
            const performanceAfter = transaction.performanceContribution?.status === 'UNKNOWN'
                ? undefined
                : transaction.performanceContribution
                    ? performanceBefore + transaction.performanceContribution.amount
                    : transaction.performanceContributionAmount
                        ? performanceBefore + transaction.performanceContributionAmount
                        : undefined;
            return {
                transaction,
                ...(performanceAfter !== undefined && { performanceBefore, performanceAfter }),
            };
        } finally {
            inFlight.current = false;
        }
    }, [
        addTransaction,
        benefitMonth,
        cards,
        catalogVersion,
        onBrandRecorded,
        performances,
        storageMode,
        updatePerformance,
    ]);
}

/** The toast shown after a record, telling how it moved the card's performance. */
export function getRecordedPaymentMessage(
    transaction: TransactionHistory,
    formatWon: (value: number) => string,
): string {
    if (transaction.performanceContribution?.status === 'UNKNOWN') {
        return '결제를 기록했어요 · 카드 실적 반영 여부는 카드사에서 확인해주세요.';
    }
    if (transaction.performanceContributionAmount) {
        return `기록 완료 · 예상 실적에 ${formatWon(transaction.performanceContributionAmount)} 반영`;
    }
    return '선택한 혜택 조합을 기록했습니다.';
}
