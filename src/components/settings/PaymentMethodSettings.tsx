'use client';

import clsx from 'clsx';
import { ChevronDown, ChevronUp, Wallet } from 'lucide-react';
import { cardMethodName, usePaymentAppPlatform } from '@/components/payment/PaymentAppButtons';
import { usePaymentAppPreferences } from '@/hooks/usePaymentAppPreferences';
import { useWorkspacePaymentPreferences } from '@/hooks/useWorkspacePaymentPreferences';
import { useAppStore } from '@/store/useAppStore';
import type { Card, PaymentMethodId, PaymentOpenMode, PaymentPayId } from '@/types';
import { PAYMENT_APPS, type PaymentAppId } from '@/utils/paymentAppLinks';
import {
    getOpenablePayIds,
    getOpenMode,
    getPayRouteStatus,
    movePaymentMethod,
    orderPayMethods,
    PAYMENT_PAY_NAMES,
    setPaymentMethodOrder,
    setPayRouteCheck,
    type PayRouteStatus,
} from '@/utils/paymentPreferences';

const PAY_APP_IDS = { kakaopay: 'kakaotalk', naverpay: 'naverpay' } as const;
const METHOD_APP_IDS: Record<PaymentMethodId, PaymentAppId> = { CARD: 'samsungwallet', ...PAY_APP_IDS };
const CODE_LABELS: Record<PaymentPayId, string> = { kakaopay: '바코드', naverpay: 'QR' };
const MODE_LABEL = (payId: PaymentPayId, mode: PaymentOpenMode) =>
    mode === 'SAMSUNG_PAY' ? '삼성페이' : CODE_LABELS[payId];

function Segmented<T extends string>({
    label,
    value,
    options,
    disabled,
    onChange,
}: {
    label: string;
    value: T;
    options: Array<{ value: T; label: string }>;
    disabled?: boolean;
    onChange: (value: T) => void;
}) {
    return (
        <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-2xl bg-gray-100 p-1">
            {options.map(option => (
                <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={value === option.value}
                    disabled={disabled}
                    onClick={() => value !== option.value && onChange(option.value)}
                    className={clsx(
                        'min-h-11 flex-1 rounded-xl px-2 text-[11px] font-black transition-colors',
                        value === option.value ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                    )}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

export function PaymentMethodSettings({ cards }: { cards: Card[] }) {
    const enabledPayProviderIds = useAppStore(state => state.benefitProfile.enabledPayProviderIds);
    const { payment, update, isSaving } = useWorkspacePaymentPreferences();
    const { preferences: browserPreferences, setHidden } = usePaymentAppPreferences();
    const payIds = getOpenablePayIds(enabledPayProviderIds);
    const platform = usePaymentAppPlatform();
    const methods = orderPayMethods(['CARD', ...payIds], payment.methodOrder);
    const methodName = (method: PaymentMethodId) => (
        method === 'CARD' ? cardMethodName(platform === 'android') : PAYMENT_PAY_NAMES[method]
    );
    // Moves within the methods shown here; pays not registered keep their place after them.
    const move = (method: PaymentMethodId, delta: -1 | 1) => void update(current => setPaymentMethodOrder(
        current,
        [...movePaymentMethod(methods, method, delta), ...current.methodOrder],
    ));
    const cardCompanies = [...new Set(cards.map(card => card.company).filter(Boolean))];
    const modeOf = (payId: PaymentPayId) => getOpenMode(
        payment,
        payId,
        browserPreferences.preferredModes[PAY_APP_IDS[payId]],
    );
    const hiddenApps = methods.filter(method => (
        browserPreferences.hiddenAppIds.includes(METHOD_APP_IDS[method])
    ));

    return (
        <section id="payment-methods" className="scroll-mt-24">
            <div className="mb-4 flex items-center gap-2 px-1">
                <div className="rounded-lg bg-gray-100 p-2 text-gray-700">
                    <Wallet className="h-4 w-4" />
                </div>
                <div>
                    <h2 className="text-sm font-bold text-gray-900">결제수단</h2>
                    <p className="text-[10px] text-gray-500">
                        페이 혜택이 없는 결제에서 먼저 보여 줄 순서와 앱을 여는 방식이에요.
                    </p>
                </div>
            </div>
            <div className="space-y-5 rounded-3xl border border-gray-100 bg-white p-4 shadow-sm">
                {payIds.length === 0 ? (
                    <p className="rounded-2xl bg-gray-50 px-3 py-4 text-center text-[11px] font-bold text-gray-500">
                        위 혜택 설정에서 카카오페이나 네이버페이를 등록하면 고를 수 있어요.
                    </p>
                ) : (
                    <>
                        <div className="space-y-2">
                            <div>
                                <p className="text-[11px] font-black text-gray-900">결제수단 우선순위</p>
                                <p className="mt-0.5 text-[10px] font-bold text-gray-500">
                                    결제 화면에는 맨 위 하나만 보이고, 나머지는 결제수단 더보기에 있어요.
                                </p>
                            </div>
                            <ol className="space-y-1.5" aria-label="결제수단 우선순위">
                                {methods.map((method, index) => (
                                    <li
                                        key={method}
                                        className="flex items-center gap-2 rounded-2xl bg-gray-50 py-1 pl-3 pr-1"
                                        data-testid={`method-order-${method}`}
                                    >
                                        <span className="w-4 text-[11px] font-black text-gray-400">{index + 1}</span>
                                        <span className="flex-1 text-xs font-black text-gray-900">{methodName(method)}</span>
                                        <button
                                            type="button"
                                            aria-label={`${methodName(method)} 위로`}
                                            disabled={isSaving || index === 0}
                                            onClick={() => move(method, -1)}
                                            className="flex h-11 w-11 items-center justify-center rounded-xl text-gray-600 disabled:opacity-25"
                                        >
                                            <ChevronUp className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={`${methodName(method)} 아래로`}
                                            disabled={isSaving || index === methods.length - 1}
                                            onClick={() => move(method, 1)}
                                            className="flex h-11 w-11 items-center justify-center rounded-xl text-gray-600 disabled:opacity-25"
                                        >
                                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                    </li>
                                ))}
                            </ol>
                        </div>

                        <div className="space-y-3">
                            <p className="text-[11px] font-black text-gray-900">앱을 여는 방식</p>
                            {payIds.map(payId => (
                                <div key={payId} className="space-y-1.5">
                                    <p className="text-[10px] font-bold text-gray-500">{PAYMENT_PAY_NAMES[payId]}</p>
                                    <Segmented
                                        label={`${PAYMENT_PAY_NAMES[payId]} 여는 방식`}
                                        value={modeOf(payId)}
                                        disabled={isSaving}
                                        options={[
                                            { value: 'SAMSUNG_PAY', label: '삼성페이' },
                                            { value: 'CODE', label: CODE_LABELS[payId] },
                                        ]}
                                        onChange={mode => void update(current => ({
                                            ...current,
                                            openModes: { ...current.openModes, [payId]: mode },
                                        }))}
                                    />
                                </div>
                            ))}
                        </div>

                        <div className="space-y-3">
                            <div>
                                <p className="text-[11px] font-black text-gray-900">페이로 냈을 때 카드 혜택</p>
                                <p className="mt-0.5 text-[10px] font-bold leading-relaxed text-gray-500">
                                    페이 결제는 카드사·여는 방식에 따라 카드 혜택이 빠지기도 해요.
                                    직접 써 보고 확인한 결과를 적어 두면 결제 화면에 표시해요.
                                </p>
                            </div>
                            {cardCompanies.length === 0 && (
                                <p className="text-[10px] font-bold text-gray-400">내 카드를 고르면 여기에 나와요.</p>
                            )}
                            {cardCompanies.flatMap(cardCompany => payIds.map(payId => {
                                const route = { payId, mode: modeOf(payId), cardCompany };
                                const status = getPayRouteStatus(payment, route);
                                return (
                                    <div key={`${cardCompany}:${payId}`} className="space-y-1.5" data-testid="pay-route-setting">
                                        <p className="text-[10px] font-bold text-gray-500">
                                            {cardCompany} · {PAYMENT_PAY_NAMES[payId]} {MODE_LABEL(payId, route.mode)}
                                        </p>
                                        <Segmented<PayRouteStatus>
                                            label={`${cardCompany} ${PAYMENT_PAY_NAMES[payId]} 카드 혜택`}
                                            value={status}
                                            disabled={isSaving}
                                            options={[
                                                { value: 'UNCHECKED', label: '모름' },
                                                { value: 'APPLIED', label: '들어와요' },
                                                { value: 'NOT_APPLIED', label: '안 들어와요' },
                                            ]}
                                            onChange={next => void update(current => setPayRouteCheck(
                                                current,
                                                route,
                                                next === 'UNCHECKED' ? undefined : next === 'APPLIED',
                                            ))}
                                        />
                                    </div>
                                );
                            }))}
                        </div>

                        {hiddenApps.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                                {hiddenApps.map(method => (
                                    <button
                                        key={method}
                                        type="button"
                                        onClick={() => setHidden(METHOD_APP_IDS[method], false)}
                                        className="min-h-11 rounded-xl border border-gray-200 px-3 text-[11px] font-black text-gray-700"
                                    >
                                        숨긴 {PAYMENT_APPS[METHOD_APP_IDS[method]].name} 버튼 다시 보이기
                                    </button>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
        </section>
    );
}
