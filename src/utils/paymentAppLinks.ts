import type {
    BenefitCombination,
    BenefitLayer,
    PaymentOpenMode,
    PaymentPayId,
    PromotionOffer,
    TelecomMembership,
} from '@/types';

// Deep links checked on the owner's Android phone on 2026-10-28.
// None of them is officially documented, so an app update can change them.
// See docs/payment-app-deeplinks-2026-10.md.

export type PaymentAppId =
    | 'kakaotalk'
    | 'kakaopay'
    | 'naverpay'
    | 'tmembership'
    | 'ktmembership'
    | 'uplusone'
    | 'samsungwallet';
export type PaymentAppMode = PaymentOpenMode;
export type PaymentAppPlatform = 'android' | 'ios' | 'other';

interface PaymentApp {
    name: string;
    androidPackage: string;
    /** Missing for Android-only apps. */
    appStoreId?: string;
}

export const PAYMENT_APPS: Record<PaymentAppId, PaymentApp> = {
    kakaotalk: { name: '카카오톡', androidPackage: 'com.kakao.talk', appStoreId: '362057947' },
    kakaopay: { name: '카카오페이', androidPackage: 'com.kakaopay.app', appStoreId: '1464496236' },
    naverpay: { name: '네이버페이', androidPackage: 'com.naverfin.payapp', appStoreId: '1554807824' },
    tmembership: { name: 'T멤버십', androidPackage: 'com.tms', appStoreId: '464205249' },
    ktmembership: { name: 'KT멤버십', androidPackage: 'com.olleh.android.oc2', appStoreId: '451095024' },
    uplusone: { name: 'U+one', androidPackage: 'com.lguplus.mobile.cs', appStoreId: '945578864' },
    samsungwallet: { name: '삼성월렛', androidPackage: 'com.samsung.android.spay' },
};

export interface PaymentAppLink {
    mode: PaymentAppMode;
    label: string;
    scheme: string;
    /** Everything after `scheme://`. */
    path: string;
    /** The app maker's own web link that opens the app itself, so no intent wrapper is added. */
    asIs?: true;
    /**
     * The app link that web link ends up opening, used directly on phones. Android keeps the web
     * link as its fallback; iOS has none, which loses nothing when the web link only forwards here.
     */
    app?: { appId: PaymentAppId; scheme: string; path: string };
    /**
     * On Android only, a different app to try first, falling back to `fallbackUrl` (https, which
     * Chrome requires) when it is missing. Other platforms keep the link itself.
     */
    androidApp?: { appId: PaymentAppId; scheme: string; path: string; fallbackUrl: string };
}

export interface PaymentAppAction {
    appId: PaymentAppId;
    /** The pay this app pays with, whose saved open mode picks the link. */
    payId?: PaymentPayId;
    /** What the button calls it, when that differs from the app, e.g. KakaoPay inside KakaoTalk. */
    title?: string;
    links: PaymentAppLink[];
    /** The card or funding to pick in the app, which a link cannot choose. */
    hint?: string;
    /** A membership whose fixed number the page draws itself, with the app link as a fallback. */
    barcode?: MembershipBarcodeInfo;
}

export interface MembershipBarcodeInfo {
    providerId: string;
    /** What the membership is called, e.g. "KT멤버십". */
    name: string;
    /** How to reach the barcode after the app link opens the app home. */
    appHint?: string;
}

export function isPaymentAppId(value: unknown): value is PaymentAppId {
    return typeof value === 'string' && Object.hasOwn(PAYMENT_APPS, value);
}

interface MembershipApp {
    appId: PaymentAppId;
    /** What the membership is called in hints, e.g. "T멤버십". */
    name: string;
    link: PaymentAppLink;
    /** When the link opens the app but not its barcode, how to get there. */
    openHint?: string;
    /**
     * The barcode is a fixed membership number, so the page can draw it from a number the user
     * saved on this device instead of sending them through the app.
     */
    fixedNumber?: boolean;
}

/** Telecom memberships whose barcode screen a link was verified to open, by provider id. */
const MEMBERSHIP_APPS: Partial<Record<string, MembershipApp>> = {
    skt: {
        appId: 'tmembership',
        name: 'T멤버십',
        link: { mode: 'CODE', label: '바코드', scheme: 'mponepass', path: 'native/barcode' },
    },
    // Opens the app home, which has a one-tap 바코드 button (2026-12-02, 26.10.01).
    // The barcode screen's own page key is obfuscated in the APK.
    kt: {
        appId: 'ktmembership',
        name: 'KT멤버십',
        link: { mode: 'CODE', label: '앱', scheme: 'ktmembership', path: 'olleh' },
        openHint: '앱이 열리면 홈의 [바코드]를 눌러 보여 주세요.',
        // No link reaches the barcode screen (2026-12-02), but the number does not change.
        fixedNumber: true,
    },
    // A verified App Link that opens the app home after its simple login (2026-12-02, 7.0.33).
    // The APK is encrypted, so no link to the 혜택 tab or barcode is known.
    lguplus: {
        appId: 'uplusone',
        name: 'U+멤버십',
        link: { mode: 'CODE', label: '앱', scheme: 'https', path: 'go.lguplus.com' },
        openHint: 'U+one이 열리면 아래 [혜택] 탭에서 멤버십 바코드를 보여 주세요.',
        fixedNumber: true,
    },
};

function membershipAction(providerId: string, app: MembershipApp, counted: boolean): PaymentAppAction {
    const hint = counted
        ? '결제 전에 멤버십 바코드를 먼저 보여 주세요.'
        : `${app.name} 제휴 매장이에요. 대상 상품이면 할인·적립되니 결제 전에 바코드를 보여 주세요.`;
    if (app.fixedNumber) {
        return {
            appId: app.appId,
            links: [app.link],
            hint,
            barcode: { providerId, name: app.name, appHint: app.openHint },
        };
    }
    return {
        appId: app.appId,
        links: [app.link],
        hint: [hint, app.openHint].filter(Boolean).join(' '),
    };
}

const localDate = (now: Date) => [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
].join('-');

/**
 * Memberships the user holds that are partners of this brand today and have a barcode link.
 * Most telecom offers only cover some items, so they rarely become a counted step,
 * but the barcode is still worth showing.
 */
export function membershipPartnerProviderIds(
    offers: Pick<PromotionOffer, 'providerId' | 'brandIds' | 'startsAt' | 'endsAt'>[],
    brandId: string | undefined,
    memberships: Pick<TelecomMembership, 'providerId'>[],
    now = new Date(),
): string[] {
    if (!brandId) return [];
    const today = localDate(now);
    return memberships.map(item => item.providerId).filter(providerId => (
        MEMBERSHIP_APPS[providerId] !== undefined &&
        offers.some(offer => (
            offer.providerId === providerId &&
            offer.brandIds.includes(brandId) &&
            (!offer.startsAt || offer.startsAt.slice(0, 10) <= today) &&
            (!offer.endsAt || offer.endsAt.slice(0, 10) >= today)
        ))
    ));
}

// The GoodDeal home inside the KakaoPay app, the link the GoodDeal observer app opens.
const GOODDEAL_HOME_PATH = 'payweb?url=https%3A%2F%2Fgood-deal-web.kakaopay.com%2Fhome%2Fall';

/**
 * The brand's GoodDeal payment page, in the form KakaoPay's share link redirects to, without its
 * share-channel tag. Opened as a plain https link, as checked on the owner's phone on 2026-12-02.
 */
/**
 * The query of KakaoPay's own share link for a brand's GoodDeal page. That share page
 * (link.kakaopay.com/u/payweb) only forwards it to `kakaotalk://kakaopay/payweb` on every OS (its
 * link-web build 4fe6256, read on 2026-12-04), so phones can skip the page.
 */
/**
 * KakaoPay's own web link that forwards `/u/<path>` to `kakaotalk://kakaopay/<path>` (its link-web
 * build 4fe6256, read on 2026-12-04), usable where only https is allowed.
 */
function kakaoTalkPayWebLink(talkPath: string): string {
    return `https://link.kakaopay.com/u/${talkPath}`;
}

function goodDealBrandQuery(goodDealId: string): string {
    const page = `https://good-deal-web.kakaopay.com/payment/${goodDealId}` +
        '?appType=KAKAOPAY&back_funnel=HOME&isAuth=false&lockStatus=false';
    return `url=${encodeURIComponent(page)}&bg_color=bg_grey&navigation=hide`;
}

/** GoodDeal brand ids look like `brd-6a62c889-d0cc4e-54edb880c2` or a full `brd-<uuid>`. */
export function isGoodDealId(value: string): boolean {
    return /^brd-[0-9a-f]{6,12}(?:-[0-9a-f]{2,12}){2,4}$/.test(value);
}

/**
 * GoodDeal ids come from the catalog (`Brand.goodDealId`), which only holds ids taken from
 * KakaoPay's own share links: a guessed GoodDeal link logged the user out of KakaoPay on 2026-12-02.
 */
export function goodDealAction(goodDealId?: string): PaymentAppAction {
    if (goodDealId && isGoodDealId(goodDealId)) {
        return {
            appId: 'kakaopay',
            title: '카카오페이',
            links: [{
                mode: 'CODE',
                label: '굿딜',
                scheme: 'https',
                path: `link.kakaopay.com/u/payweb?${goodDealBrandQuery(goodDealId)}`,
                asIs: true,
                app: { appId: 'kakaotalk', scheme: 'kakaotalk', path: `kakaopay/payweb?${goodDealBrandQuery(goodDealId)}` },
            }],
            hint: '이 브랜드의 굿딜 결제 화면이 바로 열려요. 키오스크나 포스기에서 바코드를 스캔하세요.',
        };
    }
    return {
        appId: 'kakaopay',
        title: '카카오페이',
        links: [{ mode: 'CODE', label: '굿딜', scheme: 'kakaopay', path: GOODDEAL_HOME_PATH }],
        hint: '굿딜에서 이 매장 브랜드를 고르면 바코드가 떠요. 키오스크나 포스기에서 그 바코드를 스캔하세요.',
    };
}

function payAction(combination: BenefitCombination, goodDealId?: string): PaymentAppAction | undefined {
    const card = combination.cardName;
    // GoodDeal pays on its own page, not the KakaoPay payment screen: picking the brand on the
    // GoodDeal home shows a brand barcode that the kiosk or POS scans like a voucher.
    // Brands with a known GoodDeal id open their payment page directly.
    if (combination.payProviderId === 'kakaopay-gooddeal') {
        return goodDealAction(goodDealId);
    }
    if (combination.payProviderId === 'kakaopay') {
        if (combination.fundingType !== 'CARD' && combination.fundingType !== 'MONEY') return undefined;
        // KakaoTalk, which almost everyone has, opens KakaoPay on pay money. For cards Android
        // first tries the KakaoPay app, which starts on a registered card (checked 2026-10), and
        // falls back to KakaoTalk for people who pay only there. Picking the card itself needs a
        // per-user `kard_key` the web cannot get, and iOS has no fallback, so it stays on KakaoTalk.
        const byCard = combination.fundingType === 'CARD';
        const link = (mode: PaymentAppMode, label: string, talkPath: string, appPath: string): PaymentAppLink => ({
            mode,
            label,
            scheme: 'kakaotalk',
            path: `kakaopay/${talkPath}`,
            ...(byCard && { androidApp: { appId: 'kakaopay', scheme: 'kakaopay', path: appPath, fallbackUrl: kakaoTalkPayWebLink(talkPath) } }),
        });
        return {
            appId: 'kakaotalk',
            payId: 'kakaopay',
            title: '카카오페이',
            links: [
                link('CODE', '바코드', 'offline', 'payment/offline'),
                link('SAMSUNG_PAY', '삼성페이', 'offline?screen=spay', 'payment/spay'),
            ],
            hint: !byCard
                ? '카카오톡에서 페이머니 결제 화면이 열려요.'
                : card
                    ? `결제 카드를 ${card}로 바꿔 결제하세요.`
                    : '결제 카드를 추천 카드로 바꿔 결제하세요.',
        };
    }
    if (combination.payProviderId === 'naverpay') {
        const qr: PaymentAppLink = {
            mode: 'CODE',
            label: 'QR',
            scheme: 'naverpayapp',
            path: 'showservicemenu?menuName=payment&subMenuName=qr',
        };
        if (combination.fundingType === 'CARD') {
            return {
                appId: 'naverpay',
                payId: 'naverpay',
                links: [
                    qr,
                    {
                        mode: 'SAMSUNG_PAY',
                        label: '삼성페이',
                        scheme: 'naverpayapp',
                        path: 'showservicemenu?menuName=payment&subMenuName=mst',
                    },
                ],
                hint: card
                    ? `마지막에 쓴 카드가 선택돼요. ${card}인지 확인하세요.`
                    : undefined,
            };
        }
        if (combination.fundingType === 'MONEY') {
            return {
                appId: 'naverpay',
                payId: 'naverpay',
                links: [qr],
                hint: '마지막에 쓴 결제수단이 선택돼요. Npay 머니인지 확인하세요.',
            };
        }
    }
    // Other providers are not verified yet.
    return undefined;
}

/**
 * App buttons for one card of the "pay in this order" list.
 * The membership barcode goes first, on the discount card; the pay app goes on the pay card.
 */
export function getPaymentAppActions(
    combination: BenefitCombination,
    layer: BenefitLayer,
    options: { membershipPartners?: readonly string[]; goodDealId?: string } = {},
): PaymentAppAction[] {
    if (layer === 'DISCOUNT') {
        return Object.entries(MEMBERSHIP_APPS).flatMap(([providerId, app]) => {
            if (!app) return [];
            const counted = combination.steps.some(step => step.providerId === providerId);
            return counted || options.membershipPartners?.includes(providerId)
                ? [membershipAction(providerId, app, counted)]
                : [];
        });
    }
    if (layer === 'PAY') {
        const pay = payAction(combination, options.goodDealId);
        return pay ? [pay] : [];
    }
    return [];
}

/**
 * When the recommendation is a plain card payment, no pay adds a benefit, so the user can pay
 * with the card itself or through any pay they registered. Returns the pay app for each such pay,
 * or nothing when a pay is part of the recommendation and must be used.
 */
export function getPayChoiceActions(
    combination: BenefitCombination,
    payIds: readonly PaymentPayId[],
): Partial<Record<PaymentPayId, PaymentAppAction>> | undefined {
    if (combination.payProviderId || combination.fundingType !== 'CARD' || !combination.cardId) {
        return undefined;
    }
    const actions: Partial<Record<PaymentPayId, PaymentAppAction>> = {};
    payIds.forEach(payId => {
        const action = payAction({ ...combination, payProviderId: payId });
        if (action) actions[payId] = action;
    });
    return actions;
}

// Samsung Wallet 6.1.16's home, checked on the owner's phone on 2026-12-02 (cold and warm).
// On that phone the home is the pay screen: the card comes up and asks for a fingerprint.
// `samsungpay://simplepay` reaches the pay screen activity but crashes it, since that screen
// expects extras from the side key or home handle. See docs/payment-app-deeplinks-2026-10.md section 8.
const SAMSUNG_PAY_CARD_LINK: PaymentAppLink = {
    mode: 'SAMSUNG_PAY',
    label: '삼성페이',
    scheme: 'samsungpay',
    path: 'launch?action=main',
};

/**
 * The card payment itself: Samsung Pay, the usual way to pay a card by phone on Android.
 * A link cannot pick the card, so the screen tells the user which card to pick.
 * Samsung Wallet is Android only, so buttons skip it elsewhere (`isAppOnPlatform`).
 */
export function cardPayAction(): PaymentAppAction {
    return { appId: 'samsungwallet', title: '삼성페이', links: [SAMSUNG_PAY_CARD_LINK] };
}

/** Whether a phone on this platform can have the app. Android-only apps have no App Store id. */
export function isAppOnPlatform(appId: PaymentAppId, platform: PaymentAppPlatform): boolean {
    return platform !== 'ios' || PAYMENT_APPS[appId].appStoreId !== undefined;
}

/** The one link a button opens: the saved mode when the app has it, otherwise its first link. */
export function pickLink(links: PaymentAppLink[], mode?: PaymentAppMode): PaymentAppLink {
    return links.find(link => link.mode === mode) ?? links[0];
}

export function appStoreUrl(appId: PaymentAppId, platform: PaymentAppPlatform): string {
    const app = PAYMENT_APPS[appId];
    return platform === 'ios' && app.appStoreId
        ? `https://apps.apple.com/kr/app/id${app.appStoreId}`
        : `https://play.google.com/store/apps/details?id=${app.androidPackage}`;
}

export function appMissingPath(appId: PaymentAppId): string {
    return `/app-missing?app=${appId}`;
}

/**
 * Android Chrome opens the app, or goes to `fallbackUrl` when it is not installed.
 * iOS has no fallback, so it gets the bare scheme.
 * An `asIs` link opens the app by itself, so every platform gets it unchanged.
 */
export function buildPaymentAppHref(
    appId: PaymentAppId,
    link: PaymentAppLink,
    platform: PaymentAppPlatform,
    origin: string,
): string {
    if (platform === 'android' && link.androidApp) {
        const first = link.androidApp;
        return `intent://${first.path}#Intent;scheme=${first.scheme};` +
            `package=${PAYMENT_APPS[first.appId].androidPackage};` +
            `S.browser_fallback_url=${encodeURIComponent(first.fallbackUrl)};end`;
    }
    if (platform === 'ios' && link.app) return `${link.app.scheme}://${link.app.path}`;
    if (platform === 'android' && link.app) {
        const direct = link.app;
        return `intent://${direct.path}#Intent;scheme=${direct.scheme};` +
            `package=${PAYMENT_APPS[direct.appId].androidPackage};` +
            `S.browser_fallback_url=${encodeURIComponent(`${link.scheme}://${link.path}`)};end`;
    }
    if (platform !== 'android' || link.asIs) return `${link.scheme}://${link.path}`;
    const fallback = encodeURIComponent(`${origin}${appMissingPath(appId)}`);
    return `intent://${link.path}#Intent;scheme=${link.scheme};` +
        `package=${PAYMENT_APPS[appId].androidPackage};S.browser_fallback_url=${fallback};end`;
}

export function detectPaymentAppPlatform(userAgent: string, maxTouchPoints = 0): PaymentAppPlatform {
    if (/Android/i.test(userAgent)) return 'android';
    if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
    // iPadOS reports itself as a Mac.
    if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
    return 'other';
}

export interface PaymentAppPreferences {
    hiddenAppIds: PaymentAppId[];
    preferredModes: Partial<Record<PaymentAppId, PaymentAppMode>>;
}

export const EMPTY_PAYMENT_APP_PREFERENCES: PaymentAppPreferences = {
    hiddenAppIds: [],
    preferredModes: {},
};

export function parsePaymentAppPreferences(raw: string | null): PaymentAppPreferences {
    if (!raw) return EMPTY_PAYMENT_APP_PREFERENCES;
    try {
        const value: unknown = JSON.parse(raw);
        if (!value || typeof value !== 'object') return EMPTY_PAYMENT_APP_PREFERENCES;
        const record = value as Record<string, unknown>;
        const hiddenAppIds = Array.isArray(record.hiddenAppIds)
            ? [...new Set(record.hiddenAppIds.filter(isPaymentAppId))]
            : [];
        const preferredModes: PaymentAppPreferences['preferredModes'] = {};
        if (record.preferredModes && typeof record.preferredModes === 'object') {
            Object.entries(record.preferredModes as Record<string, unknown>).forEach(([appId, mode]) => {
                if (isPaymentAppId(appId) && (mode === 'CODE' || mode === 'SAMSUNG_PAY')) {
                    preferredModes[appId] = mode;
                }
            });
        }
        return { hiddenAppIds, preferredModes };
    } catch {
        return EMPTY_PAYMENT_APP_PREFERENCES;
    }
}
