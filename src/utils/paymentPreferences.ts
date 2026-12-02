import type {
    PaymentMethodId,
    PaymentOpenMode,
    PaymentPayId,
    PaymentPreferences,
    PayRouteCheck,
} from '@/types';

export const PAYMENT_PAY_IDS: readonly PaymentPayId[] = ['kakaopay', 'naverpay'];
export const PAYMENT_PAY_NAMES: Record<PaymentPayId, string> = {
    kakaopay: '카카오페이',
    naverpay: '네이버페이',
};
/** Samsung Pay mode is the one the owner confirmed keeps the card benefit (Shinhan via KakaoPay). */
export const DEFAULT_PAYMENT_OPEN_MODE: PaymentOpenMode = 'SAMSUNG_PAY';
const MAX_ROUTE_CHECKS = 100;
/** The card (Samsung Pay) first, then KakaoPay, then Naver Pay. */
export const DEFAULT_PAYMENT_METHOD_ORDER: readonly PaymentMethodId[] = ['CARD', 'kakaopay', 'naverpay'];

export const isPaymentPayId = (value: unknown): value is PaymentPayId =>
    typeof value === 'string' && (PAYMENT_PAY_IDS as readonly string[]).includes(value);

const isOpenMode = (value: unknown): value is PaymentOpenMode =>
    value === 'CODE' || value === 'SAMSUNG_PAY';

const isPaymentMethodId = (value: unknown): value is PaymentMethodId =>
    value === 'CARD' || isPaymentPayId(value);

/** Known methods in the given order without repeats, then any missing ones in the default order. */
const completeMethodOrder = (order: readonly unknown[]): PaymentMethodId[] => {
    const known = [...new Set(order.filter(isPaymentMethodId))];
    return [...known, ...DEFAULT_PAYMENT_METHOD_ORDER.filter(method => !known.includes(method))];
};

export const createDefaultPaymentPreferences = (): PaymentPreferences => ({
    defaultMethod: DEFAULT_PAYMENT_METHOD_ORDER[0],
    methodOrder: [...DEFAULT_PAYMENT_METHOD_ORDER],
    openModes: {},
    routeChecks: [],
});

export const hasMeaningfulPaymentPreferences = (value: PaymentPreferences) => (
    value.methodOrder.some((method, index) => method !== DEFAULT_PAYMENT_METHOD_ORDER[index]) ||
    Object.keys(value.openModes).length > 0 ||
    value.routeChecks.length > 0
);

const sameRoute = (
    a: Pick<PayRouteCheck, 'payId' | 'mode' | 'cardCompany'>,
    b: Pick<PayRouteCheck, 'payId' | 'mode' | 'cardCompany'>,
) => a.payId === b.payId && a.mode === b.mode && a.cardCompany === b.cardCompany;

/**
 * Reads saved payment settings. Entries this version does not know (for example a pay added
 * later) are dropped instead of failing, so an older app can still open a newer workspace.
 */
export function parsePaymentPreferences(value: unknown, label: string): PaymentPreferences {
    if (value === undefined) return createDefaultPaymentPreferences();
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label} workspace의 결제수단 설정이 올바르지 않습니다.`);
    }
    const record = value as Record<string, unknown>;
    // Before the order existed, a pay the user picked as default led and the rest kept the default order.
    const methodOrder = completeMethodOrder(Array.isArray(record.methodOrder)
        ? record.methodOrder
        : isPaymentPayId(record.defaultMethod) ? [record.defaultMethod] : []);
    const openModes: PaymentPreferences['openModes'] = {};
    if (record.openModes && typeof record.openModes === 'object') {
        Object.entries(record.openModes as Record<string, unknown>).forEach(([payId, mode]) => {
            if (isPaymentPayId(payId) && isOpenMode(mode)) openModes[payId] = mode;
        });
    }
    const routeChecks: PayRouteCheck[] = [];
    if (Array.isArray(record.routeChecks)) {
        record.routeChecks.forEach(item => {
            if (!item || typeof item !== 'object') return;
            const check = item as Record<string, unknown>;
            const checkedAt = typeof check.checkedAt === 'string' ? new Date(check.checkedAt) : null;
            if (
                !isPaymentPayId(check.payId) ||
                !isOpenMode(check.mode) ||
                typeof check.cardCompany !== 'string' ||
                !check.cardCompany.trim() ||
                check.cardCompany.length > 100 ||
                typeof check.cardBenefitApplied !== 'boolean' ||
                !checkedAt ||
                Number.isNaN(checkedAt.getTime())
            ) return;
            const parsed: PayRouteCheck = {
                payId: check.payId,
                mode: check.mode,
                cardCompany: check.cardCompany,
                cardBenefitApplied: check.cardBenefitApplied,
                checkedAt: checkedAt.toISOString(),
            };
            const existing = routeChecks.findIndex(other => sameRoute(other, parsed));
            if (existing >= 0) routeChecks[existing] = parsed;
            else routeChecks.push(parsed);
        });
    }
    return {
        defaultMethod: methodOrder[0],
        methodOrder,
        openModes,
        routeChecks: routeChecks.slice(-MAX_ROUTE_CHECKS),
    };
}

export const getOpenMode = (
    preferences: PaymentPreferences,
    payId: PaymentPayId,
    legacyMode?: PaymentOpenMode,
): PaymentOpenMode => preferences.openModes[payId] ?? legacyMode ?? DEFAULT_PAYMENT_OPEN_MODE;

export type PayRouteStatus = 'APPLIED' | 'NOT_APPLIED' | 'UNCHECKED';

export function getPayRouteStatus(
    preferences: PaymentPreferences,
    route: Pick<PayRouteCheck, 'payId' | 'mode' | 'cardCompany'>,
): PayRouteStatus {
    const check = preferences.routeChecks.find(item => sameRoute(item, route));
    if (!check) return 'UNCHECKED';
    return check.cardBenefitApplied ? 'APPLIED' : 'NOT_APPLIED';
}

/** Saves, replaces or (with `applied: undefined`) clears one route finding. */
export function setPayRouteCheck(
    preferences: PaymentPreferences,
    route: Pick<PayRouteCheck, 'payId' | 'mode' | 'cardCompany'>,
    applied: boolean | undefined,
    now = new Date(),
): PaymentPreferences {
    const others = preferences.routeChecks.filter(item => !sameRoute(item, route));
    return {
        ...preferences,
        routeChecks: applied === undefined
            ? others
            : [...others, {
                ...route,
                cardBenefitApplied: applied,
                checkedAt: now.toISOString(),
            }].slice(-MAX_ROUTE_CHECKS),
    };
}

// GoodDeal is paid on the KakaoPay screen, so it counts as having KakaoPay.
const PAY_ALIASES: Record<string, PaymentPayId> = { 'kakaopay-gooddeal': 'kakaopay' };

/** Pays the user registered that the payment step can open, in a fixed order. */
export const getOpenablePayIds = (enabledPayIds: readonly string[]): PaymentPayId[] => {
    const owned = new Set(enabledPayIds.map(id => PAY_ALIASES[id] ?? id));
    return PAYMENT_PAY_IDS.filter(payId => owned.has(payId));
};

/** Saves a new order, keeping `defaultMethod` in step for older app versions. */
export const setPaymentMethodOrder = (
    preferences: PaymentPreferences,
    order: readonly PaymentMethodId[],
): PaymentPreferences => {
    const methodOrder = completeMethodOrder(order);
    return { ...preferences, methodOrder, defaultMethod: methodOrder[0] };
};

/** Moves one method up (-1) or down (+1) in the order. */
export function movePaymentMethod(
    order: readonly PaymentMethodId[],
    method: PaymentMethodId,
    delta: -1 | 1,
): PaymentMethodId[] {
    const from = order.indexOf(method);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return [...order];
    const next = [...order];
    [next[from], next[to]] = [next[to], next[from]];
    return next;
}

/** The methods this payment can use, in the user's order. */
export function orderPayMethods(
    available: readonly PaymentMethodId[],
    methodOrder: readonly PaymentMethodId[],
): PaymentMethodId[] {
    return completeMethodOrder(methodOrder).filter(method => available.includes(method));
}
