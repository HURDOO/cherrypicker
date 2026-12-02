'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { CreditCard, ExternalLink } from 'lucide-react';
import { usePaymentAppPreferences } from '@/hooks/usePaymentAppPreferences';
import { useWorkspacePaymentPreferences } from '@/hooks/useWorkspacePaymentPreferences';
import type { PaymentMethodId, PaymentOpenMode, PaymentPayId, PaymentPreferences } from '@/types';
import {
    appStoreUrl,
    buildPaymentAppHref,
    cardPayAction,
    detectPaymentAppPlatform,
    isAppOnPlatform,
    PAYMENT_APPS,
    pickLink,
    type PaymentAppAction,
    type PaymentAppId,
    type PaymentAppPlatform,
} from '@/utils/paymentAppLinks';
import {
    getOpenMode,
    getPayRouteStatus,
    orderPayMethods,
    PAYMENT_PAY_IDS,
    PAYMENT_PAY_NAMES,
    setPayRouteCheck,
    type PayRouteStatus,
} from '@/utils/paymentPreferences';
import { MembershipBarcode } from './MembershipBarcode';

// If the page is still on screen this long after a tap, the app did not open.
const APP_OPEN_TIMEOUT_MS = 1600;

const SAMSUNG_WALLET_LOGO_URL = '/brand-logos/providers/samsungwallet.png';
const PAY_LOGO_URLS: Record<PaymentPayId, string> = {
    kakaopay: '/brand-logos/providers/kakaopay.png',
    naverpay: '/brand-logos/providers/naverpay.png',
};

const noopSubscribe = () => () => {};

export function usePaymentAppPlatform(): PaymentAppPlatform {
    return useSyncExternalStore(
        noopSubscribe,
        () => detectPaymentAppPlatform(navigator.userAgent, navigator.maxTouchPoints),
        () => 'other',
    );
}

function useOrigin(): string {
    return useSyncExternalStore(noopSubscribe, () => window.location.origin, () => '');
}

/** Notices when a tapped app link left the page on screen, i.e. the app did not open. */
function useAppOpenWatcher() {
    const [notOpenedAppId, setNotOpenedAppId] = useState<PaymentAppId | null>(null);
    const timerRef = useRef<number | undefined>(undefined);

    useEffect(() => {
        const cancel = () => {
            if (document.visibilityState === 'hidden' && timerRef.current !== undefined) {
                window.clearTimeout(timerRef.current);
                timerRef.current = undefined;
            }
        };
        document.addEventListener('visibilitychange', cancel);
        window.addEventListener('pagehide', cancel);
        return () => {
            document.removeEventListener('visibilitychange', cancel);
            window.removeEventListener('pagehide', cancel);
            if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
        };
    }, []);

    const watch = useCallback((appId: PaymentAppId) => {
        setNotOpenedAppId(null);
        if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
            timerRef.current = undefined;
            if (document.visibilityState === 'visible') setNotOpenedAppId(appId);
        }, APP_OPEN_TIMEOUT_MS);
    }, []);

    return { notOpenedAppId, watch, clear: () => setNotOpenedAppId(null) };
}

function AppMissingNotice({
    appId,
    platform,
    onHide,
}: {
    appId: PaymentAppId;
    platform: PaymentAppPlatform;
    onHide: () => void;
}) {
    return (
        <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-[11px] font-black text-amber-900">
                {PAYMENT_APPS[appId].name} 앱이 열리지 않았어요. 설치되어 있지 않을 수 있어요.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
                <a
                    href={appStoreUrl(appId, platform)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center rounded-xl bg-amber-900 px-3 text-[11px] font-black text-white"
                >
                    설치하기
                </a>
                <button
                    type="button"
                    onClick={onHide}
                    className="inline-flex min-h-11 items-center rounded-xl border border-amber-300 bg-white px-3 text-[11px] font-black text-amber-900"
                >
                    이 버튼 숨기기
                </button>
            </div>
        </div>
    );
}

const modeLabel = (mode: PaymentOpenMode, action: PaymentAppAction) => (
    pickLink(action.links, mode).label
);

/** The saved mode for this app: the workspace setting, then what this browser used last. */
function useOpenMode() {
    const { preferences } = usePaymentAppPreferences();
    const { payment } = useWorkspacePaymentPreferences();
    return useCallback((action: PaymentAppAction): PaymentOpenMode | undefined => (
        action.payId
            ? getOpenMode(payment, action.payId, preferences.preferredModes[action.appId])
            : undefined
    ), [payment, preferences.preferredModes]);
}

const QUICK_APP_STYLES: Record<PaymentAppId, { logo?: string; color: string }> = {
    kakaotalk: { logo: 'kakaopay', color: 'bg-[#ffeb00]/25 text-[#302700]' },
    kakaopay: { logo: 'kakaopay', color: 'bg-[#ffeb00]/25 text-[#302700]' },
    naverpay: { logo: 'naverpay', color: 'bg-[#00de5a]/25 text-[#073c27]' },
    tmembership: { logo: 'skt', color: 'bg-[#3617ce]/25 text-[#552619]' },
    ktmembership: { logo: 'kt', color: 'bg-[#e8212a]/15 text-[#5c0a0e]' },
    uplusone: { logo: 'lguplus', color: 'bg-[#e6007e]/15 text-[#5c0033]' },
    samsungwallet: { logo: 'samsungwallet', color: 'bg-[#1428a0]/15 text-[#0b1660]' },
};

function PaymentAppButton({
    action,
    platform,
    origin,
    preview,
    onOpen,
}: {
    action: PaymentAppAction;
    platform: PaymentAppPlatform;
    origin: string;
    preview: boolean;
    onOpen?: () => void;
}) {
    const { preferences, setHidden } = usePaymentAppPreferences();
    const { notOpenedAppId, watch, clear } = useAppOpenWatcher();
    const openModeFor = useOpenMode();
    const [showBarcode, setShowBarcode] = useState(false);
    const app = PAYMENT_APPS[action.appId];

    if (preferences.hiddenAppIds.includes(action.appId)) {
        return (
            <button
                type="button"
                onClick={() => setHidden(action.appId, false)}
                className="min-h-11 text-[10px] font-bold text-gray-500 underline underline-offset-2"
            >
                {app.name} 열기 버튼 다시 보이기
            </button>
        );
    }

    const link = pickLink(action.links, openModeFor(action));

    const style = QUICK_APP_STYLES[action.appId];
    const label = action.appId === 'tmembership' ? 'T멤버십 바코드'
        : action.appId === 'ktmembership' ? 'KT멤버십 바코드'
        : action.appId === 'uplusone' ? 'U+멤버십 바코드'
        : link.label === '굿딜' ? '카카오페이 굿딜' : action.title ?? app.name;
    const buttonClass = 'flex min-h-14 w-full items-center justify-center gap-3 rounded-xl px-1.5 text-[12px] font-extrabold ' + style.color;
    const contents = preview && <>
        {style.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- local provider logo
            <img src={'/brand-logos/providers/' + style.logo + '.png'} alt="" className="size-7 shrink-0 rounded-lg object-contain" />
        ) : (
            <CreditCard className="size-6 shrink-0" aria-hidden="true" />
        )}
        <span>{label}</span>
    </>;
    const href = buildPaymentAppHref(action.appId, link, platform, origin);
    const missingNotice = notOpenedAppId && (
        <AppMissingNotice
            appId={notOpenedAppId}
            platform={platform}
            onHide={() => {
                setHidden(notOpenedAppId, true);
                clear();
            }}
        />
    );
    if (action.barcode) {
        // The page draws the barcode, so it works without the app and on any device.
        const appLink = platform === 'other' ? null : (
            <a href={href} onClick={() => watch(action.appId)}
                className="inline-flex min-h-11 items-center text-xs font-bold text-slate-700 underline underline-offset-2">
                {app.name} 앱에서 열기
            </a>
        );
        return (
            <div className={clsx('space-y-2', showBarcode && 'col-span-full')} data-testid={`payment-app-${action.appId}`}>
                <button
                    type="button"
                    aria-expanded={showBarcode}
                    onClick={() => {
                        if (!showBarcode) onOpen?.();
                        setShowBarcode(!showBarcode);
                    }}
                    className={preview ? buttonClass : 'flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl bg-gray-900 px-4 text-xs font-black text-white'}
                >
                    {preview ? contents : `${action.barcode.name} 바코드 ${showBarcode ? '접기' : '보기'}`}
                </button>
                {!preview && action.hint && (
                    <p className="text-[10px] font-bold leading-relaxed opacity-70">{action.hint}</p>
                )}
                {showBarcode && <MembershipBarcode barcode={action.barcode} appLink={appLink} />}
                {missingNotice}
            </div>
        );
    }
    if (preview && platform === 'other') return (
        <button type="button" disabled title="휴대폰에서 열기" className={buttonClass}>{contents}</button>
    );
    return (
        <div className="space-y-2" data-testid={`payment-app-${action.appId}`}>
            <a
                href={href}
                onClick={() => {
                    watch(action.appId);
                    onOpen?.();
                }}
                aria-label={preview ? (action.title ?? app.name) + ' ' + link.label + ' 열기' : undefined}
                className={preview ? buttonClass : 'flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl bg-gray-900 px-4 text-xs font-black text-white'}
            >
                {preview ? contents : <><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    {action.title ?? app.name} {link.label} 열기</>}
            </a>
            {!preview && action.hint && (
                <p className="text-[10px] font-bold leading-relaxed opacity-70">{action.hint}</p>
            )}
            {!preview && action.payId && action.links.length > 1 && (
                <p className="text-[10px] font-bold opacity-60">
                    여는 방식은{' '}
                    <Link href="/settings#payment-methods" className="underline underline-offset-2">
                        설정
                    </Link>
                    에서 바꿀 수 있어요.
                </p>
            )}
            {missingNotice}
        </div>
    );
}

/** Buttons that open the payment or membership app, or draw a saved membership barcode. */
export function PaymentAppButtons({ actions, preview = false, onOpen }: {
    actions: PaymentAppAction[];
    preview?: boolean;
    /** Called when a button sends the user to its app. */
    onOpen?: () => void;
}) {
    const platform = usePaymentAppPlatform();
    const origin = useOrigin();
    // Without a phone only the barcodes the page draws itself are useful.
    const onPlatform = actions.filter(action => isAppOnPlatform(action.appId, platform));
    const shown = platform === 'other' && !preview ? onPlatform.filter(action => action.barcode) : onPlatform;
    if (shown.length === 0) return null;
    return (
        <div className={preview ? clsx('mt-4 grid gap-2', shown.length === 2 && 'grid-cols-2') : 'mt-3 space-y-3'}>
            {shown.map(action => (
                <PaymentAppButton key={action.appId} action={action} platform={platform} origin={origin} preview={preview} onOpen={onOpen} />
            ))}
        </div>
    );
}

const ROUTE_STATUS: Record<PayRouteStatus | 'CARD', { label: string; mark: string; className: string }> = {
    CARD: { label: '카드 혜택 확정', mark: '✓', className: 'bg-emerald-500' },
    APPLIED: { label: '카드 혜택 확인됨', mark: '✓', className: 'bg-emerald-500' },
    UNCHECKED: { label: '카드 혜택 확인 필요', mark: '?', className: 'bg-amber-400' },
    NOT_APPLIED: { label: '카드 혜택 빠짐', mark: '!', className: 'bg-rose-500' },
};

/** A small corner mark for whether the card benefit comes through on this route. */
function StatusMark({ status }: { status: PayRouteStatus | 'CARD' }) {
    const item = ROUTE_STATUS[status];
    return (
        <span
            title={item.label}
            className={clsx(
                'absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-black leading-none text-white',
                item.className,
            )}
        >
            <span aria-hidden="true">{item.mark}</span>
            <span className="sr-only">{item.label}</span>
        </span>
    );
}

function RouteCheckPrompt({
    payId,
    mode,
    cardCompany,
    modeText,
    onAnswer,
}: {
    payId: PaymentPayId;
    mode: PaymentOpenMode;
    cardCompany: string;
    modeText: string;
    onAnswer: (applied: boolean | undefined, payment: (current: PaymentPreferences) => PaymentPreferences) => void;
}) {
    const answer = (applied: boolean | undefined) => onAnswer(
        applied,
        current => applied === undefined
            ? current
            : setPayRouteCheck(current, { payId, mode, cardCompany }, applied),
    );
    return (
        <div className="rounded-2xl border border-gray-200 bg-white/80 p-3" data-testid="pay-route-check">
            <p className="text-[11px] font-black text-gray-900">
                {PAYMENT_PAY_NAMES[payId]} {modeText}로 낸 {cardCompany} 혜택이 들어왔나요?
            </p>
            <p className="mt-0.5 text-[10px] font-bold text-gray-500">
                카드사 앱 이용내역에서 볼 수 있어요. 알려 주시면 다음부터 표시해 드려요.
            </p>
            <div className="mt-2 flex gap-2">
                <button
                    type="button"
                    onClick={() => answer(true)}
                    className="min-h-11 flex-1 rounded-xl bg-emerald-600 px-2 text-[11px] font-black text-white"
                >
                    들어왔어요
                </button>
                <button
                    type="button"
                    onClick={() => answer(false)}
                    className="min-h-11 flex-1 rounded-xl border border-rose-200 bg-white px-2 text-[11px] font-black text-rose-700"
                >
                    안 들어왔어요
                </button>
                <button
                    type="button"
                    onClick={() => answer(undefined)}
                    className="min-h-11 rounded-xl px-2 text-[11px] font-bold text-gray-500"
                >
                    나중에
                </button>
            </div>
        </div>
    );
}

/** What the card method is called: Samsung Pay where the button opens it, the plain card elsewhere. */
export const cardMethodName = (opensSamsungPay: boolean) => (opensSamsungPay ? '삼성페이' : '카드로 내기');

function MoreMethodsToggle({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
    return (
        <button
            type="button"
            aria-expanded={expanded}
            onClick={onToggle}
            className="min-h-11 shrink-0 whitespace-nowrap text-[11px] font-bold opacity-70 underline underline-offset-2"
            data-testid="more-payment-methods"
        >
            {expanded ? '접기' : '결제수단 더보기'}
        </button>
    );
}

/**
 * Payment methods for a plain card payment, where no pay adds a benefit. Only the user's first
 * method shows; the rest open under "결제수단 더보기". Each one opens its app in one tap.
 */
export function PaymentMethodPicker({
    actions,
    cardName,
    cardCompany,
}: {
    actions: Partial<Record<PaymentPayId, PaymentAppAction>>;
    cardName?: string;
    cardCompany?: string;
}) {
    const platform = usePaymentAppPlatform();
    const origin = useOrigin();
    const { preferences, setHidden } = usePaymentAppPreferences();
    const { payment, update } = useWorkspacePaymentPreferences();
    const openModeFor = useOpenMode();
    const { notOpenedAppId, watch, clear } = useAppOpenWatcher();
    const [openedPayId, setOpenedPayId] = useState<PaymentPayId | null>(null);
    const [expanded, setExpanded] = useState(false);

    const payIds = (Object.keys(actions) as PaymentPayId[])
        .filter(payId => !preferences.hiddenAppIds.includes(actions[payId]!.appId));
    if (platform === 'other' || payIds.length === 0) return null;
    const walletAction = platform === 'android' ? cardPayAction() : undefined;
    const cardAction = walletAction && !preferences.hiddenAppIds.includes(walletAction.appId)
        ? walletAction
        : undefined;

    const methods = orderPayMethods(['CARD', ...payIds], payment.methodOrder);
    const shown = expanded ? methods : methods.slice(0, 1);
    const statusOf = (payId: PaymentPayId, mode: PaymentOpenMode) => (
        cardCompany ? getPayRouteStatus(payment, { payId, mode, cardCompany }) : 'UNCHECKED'
    );
    const openedAction = openedPayId ? actions[openedPayId] : undefined;
    const openedMode = openedAction ? openModeFor(openedAction) : undefined;
    const buttonClass = clsx(
        'relative flex items-center justify-center rounded-3xl',
        shown.length === 1 ? 'flex-row gap-3 py-3' : 'flex-col gap-1.5 py-3',
    );
    const tappable = 'border border-gray-200 bg-white shadow-[0_3px_0_rgba(17,24,39,0.12)] transition-transform active:translate-y-0.5 active:shadow-none';
    const iconClass = 'h-12 w-12 rounded-2xl';

    const renderMethod = (method: PaymentMethodId) => {
        if (method === 'CARD' && cardAction) {
            const link = cardAction.links[0];
            return (
                <a
                    key="CARD"
                    href={buildPaymentAppHref(cardAction.appId, link, platform, origin)}
                    onClick={() => {
                        setOpenedPayId(null);
                        watch(cardAction.appId);
                    }}
                    aria-label={`${cardName ?? '추천 카드'}로 결제, 삼성페이 열기`}
                    className={clsx(buttonClass, tappable)}
                    data-testid="pay-method-CARD"
                >
                    <StatusMark status="CARD" />
                    {/* eslint-disable-next-line @next/next/no-img-element -- small static app icon */}
                    <img src={SAMSUNG_WALLET_LOGO_URL} alt="" className={iconClass} />
                    <span className="text-xs font-black text-gray-900">{cardMethodName(true)}</span>
                </a>
            );
        }
        if (method === 'CARD') {
            return (
                <div
                    key="CARD"
                    className={clsx(buttonClass, 'border border-dashed border-gray-300 bg-white/50')}
                    data-testid="pay-method-CARD"
                >
                    <StatusMark status="CARD" />
                    <span className={clsx(iconClass, 'flex items-center justify-center bg-gray-100 text-gray-600')}>
                        <CreditCard className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-black text-gray-700">{cardMethodName(false)}</span>
                </div>
            );
        }
        const action = actions[method]!;
        const link = pickLink(action.links, openModeFor(action) ?? 'SAMSUNG_PAY');
        return (
            <a
                key={method}
                href={buildPaymentAppHref(action.appId, link, platform, origin)}
                onClick={() => {
                    setOpenedPayId(method);
                    watch(action.appId);
                }}
                aria-label={`${PAYMENT_PAY_NAMES[method]} ${link.label}로 열기`}
                className={clsx(buttonClass, tappable)}
                data-testid={`pay-method-${method}`}
            >
                <StatusMark status={statusOf(method, link.mode)} />
                {/* eslint-disable-next-line @next/next/no-img-element -- small static app icon */}
                <img src={PAY_LOGO_URLS[method]} alt="" className={iconClass} />
                <span className="text-xs font-black text-gray-900">{PAYMENT_PAY_NAMES[method]}</span>
            </a>
        );
    };

    return (
        <div className="mt-3 space-y-2" data-testid="payment-method-picker">
            <div className="flex items-center justify-between">
                <p className="text-[11px] font-black opacity-80">누르면 바로 열려요</p>
                <Link
                    href="/settings#payment-methods"
                    className="text-[10px] font-bold opacity-60 underline underline-offset-2"
                >
                    설정
                </Link>
            </div>
            <div
                className="grid gap-2 pt-2"
                style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}
            >
                {shown.map(renderMethod)}
            </div>
            <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-bold opacity-70">
                    {cardAction ? '삼성페이·페이 앱' : '페이 앱'}에서는 {cardName ?? '추천 카드'}로 결제하세요.
                </p>
                {methods.length > 1 && (
                    <MoreMethodsToggle expanded={expanded} onToggle={() => setExpanded(!expanded)} />
                )}
            </div>
            {notOpenedAppId && (
                <AppMissingNotice
                    appId={notOpenedAppId}
                    platform={platform}
                    onHide={() => {
                        setHidden(notOpenedAppId, true);
                        clear();
                        setOpenedPayId(null);
                    }}
                />
            )}
            {!notOpenedAppId && openedPayId && openedAction && openedMode && cardCompany &&
                statusOf(openedPayId, pickLink(openedAction.links, openedMode).mode) === 'UNCHECKED' && (
                <RouteCheckPrompt
                    payId={openedPayId}
                    mode={pickLink(openedAction.links, openedMode).mode}
                    cardCompany={cardCompany}
                    modeText={modeLabel(openedMode, openedAction)}
                    onAnswer={(applied, change) => {
                        setOpenedPayId(null);
                        if (applied !== undefined) void update(change);
                    }}
                />
            )}
        </div>
    );
}

/**
 * The home amount view's payment buttons for a plain card payment: the user's first method,
 * with the others under "결제수단 더보기".
 */
export function PayChoicePreview({
    choices,
    onOpen,
}: {
    choices: Partial<Record<PaymentPayId, PaymentAppAction>>;
    onOpen?: () => void;
}) {
    const { payment } = useWorkspacePaymentPreferences();
    const { preferences } = usePaymentAppPreferences();
    const platform = usePaymentAppPlatform();
    const [expanded, setExpanded] = useState(false);
    const actionOf = (method: PaymentMethodId) => (method === 'CARD' ? cardPayAction() : choices[method]);
    const actions = orderPayMethods(['CARD', ...PAYMENT_PAY_IDS], payment.methodOrder)
        .map(actionOf)
        .filter((action): action is PaymentAppAction => (
            action !== undefined &&
            isAppOnPlatform(action.appId, platform) &&
            !preferences.hiddenAppIds.includes(action.appId)
        ));
    if (actions.length === 0) return null;
    const shown = expanded ? actions : actions.slice(0, 1);
    return (
        <>
            <PaymentAppButtons preview actions={shown} onOpen={onOpen} />
            <div className="mt-2 flex items-center justify-between gap-2">
                <p className="font-system text-[10px] text-slate-600">
                    {shown.some(action => action.payId)
                        ? '앱에서 연결 카드와 혜택 적용 여부를 확인하세요'
                        : ''}
                </p>
                {actions.length > 1 && (
                    <MoreMethodsToggle expanded={expanded} onToggle={() => setExpanded(!expanded)} />
                )}
            </div>
        </>
    );
}
