import { createHash } from 'node:crypto';
import { HttpError } from '@/lib/http-error';
import type { PromotionSourceDocumentMetadata } from '@/types';
import {
    normalizeOfficialBrandName,
    resolveOfficialBrand,
    type ParsedPromotion,
} from './promotion-parsers';
import type { CollectedPromotionSourceDocument } from './promotion-source-bundle';
import { isNoticeList, type GoodDealNoticeAnalysis } from './gooddeal-notices';

/**
 * KakaoPay GoodDeal rates read on the owner's phone by the observer app
 * (`experiments/kakaopay-gooddeal-observer`). See the app observation rules in
 * `docs/promotion-source-policy.md`.
 */
export const GOODDEAL_SOURCE_ID = 'kakaopay-gooddeal';
export const GOODDEAL_PROVIDER_ID = 'kakaopay-gooddeal';
export const GOODDEAL_HOME_URL = 'https://good-deal-web.kakaopay.com/home/all';

// Observer parser versions whose list rule was checked on the device. v1 mixed in the carousel;
// v3 adds the limits read on the brand detail screen.
const KNOWN_PARSER_VERSIONS = new Set([2, 3]);
const TERMS_PARSER_VERSION = 3;
const MAX_OBSERVATION_AGE_MS = 24 * 60 * 60 * 1_000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000;
const FIRST_ITEM_COUNT = { min: 50, max: 300 };
const ITEM_COUNT_TOLERANCE = 0.1;
const MIN_BRAND_RETENTION = 0.95;
const RATE_RANGE = { min: 1, max: 50 };
const MAX_ITEMS = 500;
const MAX_BRAND_LENGTH = 60;
const MAX_STRUCTURE_LINES = 50;
const MAX_STRUCTURE_LINE_LENGTH = 300;
const PERSONAL_MARKERS = ['님', '최근 결제'];
// The observer's structure lines are ASCII apart from the badge word it may print.
const STRUCTURE_LINE = /^[\x20-\x7e]*$/;
// GoodDeal shows `점검 중` before the name of a brand whose vouchers are not on sale, and the
// observer reads it as part of the name.
const PAUSED_PREFIX = /^점검\s*중\s*/;

/** Limits the observer read on the brand detail screen, as numbers only. */
export interface GoodDealTerms {
    /** Largest discount per payment, in won. */
    maxDiscount?: number;
    /** Payments a day that get the discount. */
    dailyCount?: number;
    /** Last day of the offer in KST, `yyyy-MM-dd`. */
    endsOn?: string;
}

/** What the detail screen of a brand gave: limits, the brand notice and its reading. */
export interface GoodDealDetail {
    /** Present only for brands whose detail screen was read (rate 10% or more). */
    terms?: GoodDealTerms;
    /** Body of the `<브랜드> 유의사항` section, public terms text only. */
    notices?: string[];
    /** Conditions read from [notices]. Set by the server. */
    noticeAnalysis?: GoodDealNoticeAnalysis;
}

export interface GoodDealItem extends GoodDealDetail {
    brand: string;
    rate: number;
    /** Under maintenance on the GoodDeal home, so the voucher cannot be bought today. */
    paused?: true;
    /** Detail read on an earlier day and kept because the rate has not changed. Set by the server. */
    carried?: GoodDealDetail & { observedAt: string };
}

export interface GoodDealObservation {
    observedAt: Date;
    kakaopayVersion: string | null;
    parserVersion: number;
    items: GoodDealItem[];
    structure: string[];
}

export interface GoodDealGateInput {
    now: Date;
    /** Brands of the last observation that passed the gate, if any. */
    previousBrands?: string[];
    /** Latest observation time already stored, passed or not. */
    latestObservedAt?: Date;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const badRequest = (message: string) => new HttpError(400, message);

const TERMS_KEYS = new Set(['maxDiscount', 'dailyCount', 'endsOn']);
const MAX_DAILY_COUNT = 10;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const isIsoDay = (value: string) => {
    const match = ISO_DAY.exec(value);
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.toISOString().slice(0, 10) === value;
};

/** Numbers only: a free-text field here could carry detail-screen text the phone should have dropped. */
function parseTerms(value: unknown): GoodDealTerms | undefined {
    const invalid = () => badRequest('상세 한도 형식이 올바르지 않습니다.');
    if (!isRecord(value) || Object.keys(value).some(key => !TERMS_KEYS.has(key))) throw invalid();
    const terms: GoodDealTerms = {};
    if (value.maxDiscount !== undefined) {
        const amount = value.maxDiscount;
        if (!Number.isSafeInteger(amount) || (amount as number) < 1 || (amount as number) > GOODDEAL_MAX_USE_AMOUNT) {
            throw invalid();
        }
        terms.maxDiscount = amount as number;
    }
    if (value.dailyCount !== undefined) {
        const count = value.dailyCount;
        if (!Number.isSafeInteger(count) || (count as number) < 1 || (count as number) > MAX_DAILY_COUNT) throw invalid();
        terms.dailyCount = count as number;
    }
    if (value.endsOn !== undefined) {
        if (typeof value.endsOn !== 'string' || !isIsoDay(value.endsOn)) throw invalid();
        terms.endsOn = value.endsOn;
    }
    return Object.keys(terms).length > 0 ? terms : undefined;
}

/** Validates an upload from the observer app. Only successful observations are accepted. */
export function parseGoodDealUpload(body: Record<string, unknown>): GoodDealObservation {
    if (body.status !== 'ok') throw badRequest('성공한 관측만 올릴 수 있습니다.');
    if (typeof body.observedAt !== 'string') throw badRequest('관측 시각이 필요합니다.');
    const observedAt = new Date(body.observedAt);
    if (Number.isNaN(observedAt.getTime())) throw badRequest('관측 시각이 올바르지 않습니다.');
    if (!Number.isSafeInteger(body.parserVersion)) throw badRequest('파서 버전이 필요합니다.');
    if (body.kakaopayVersion !== null && typeof body.kakaopayVersion !== 'string') {
        throw badRequest('카카오페이 버전이 올바르지 않습니다.');
    }
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_ITEMS) {
        throw badRequest('할인 항목 목록이 올바르지 않습니다.');
    }
    const items = body.items.map(item => {
        if (!isRecord(item) || typeof item.brand !== 'string' || typeof item.rate !== 'number') {
            throw badRequest('할인 항목 형식이 올바르지 않습니다.');
        }
        const trimmed = item.brand.trim();
        const brand = trimmed.replace(PAUSED_PREFIX, '');
        if (!brand || trimmed.length > MAX_BRAND_LENGTH || !Number.isFinite(item.rate)) {
            throw badRequest('할인 항목 형식이 올바르지 않습니다.');
        }
        // The phone drops these; seeing one means the upload is not what the app should send.
        if (PERSONAL_MARKERS.some(marker => brand.includes(marker))) {
            throw badRequest('개인 표시가 있는 항목은 받을 수 없습니다.');
        }
        if ((item.terms !== undefined || item.notices !== undefined) && body.parserVersion !== TERMS_PARSER_VERSION) {
            throw badRequest(`상세 한도는 파서 v${TERMS_PARSER_VERSION}만 보낼 수 있습니다.`);
        }
        const terms = item.terms === undefined ? undefined : parseTerms(item.terms);
        // Notice text leaves the phone only as public terms; anything else means the filter failed.
        if (item.notices !== undefined && !isNoticeList(item.notices)) {
            throw badRequest('유의사항 형식이 올바르지 않습니다.');
        }
        const notices = item.notices as string[] | undefined;
        return {
            brand,
            rate: item.rate,
            ...(brand !== trimmed && { paused: true as const }),
            ...(terms && { terms }),
            ...(notices && { notices }),
        };
    });
    const structure = body.structure ?? [];
    if (
        !Array.isArray(structure) ||
        structure.length > MAX_STRUCTURE_LINES ||
        structure.some(line => (
            typeof line !== 'string' ||
            line.length > MAX_STRUCTURE_LINE_LENGTH ||
            !STRUCTURE_LINE.test(line.replaceAll('혜택', ''))
        ))
    ) {
        throw badRequest('구조 요약이 올바르지 않습니다.');
    }
    return {
        observedAt,
        kakaopayVersion: body.kakaopayVersion as string | null,
        parserVersion: body.parserVersion as number,
        items,
        structure: structure as string[],
    };
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

/** Reasons the observation must not change the catalog; empty when it may be applied. */
export function checkGoodDealGate(observation: GoodDealObservation, input: GoodDealGateInput) {
    const reasons: string[] = [];
    const observedAt = observation.observedAt.getTime();
    const now = input.now.getTime();
    if (!KNOWN_PARSER_VERSIONS.has(observation.parserVersion)) {
        reasons.push(`알 수 없는 파서 버전입니다: v${observation.parserVersion}`);
    }
    if (observedAt > now + MAX_CLOCK_SKEW_MS) reasons.push('관측 시각이 미래입니다.');
    if (now - observedAt > MAX_OBSERVATION_AGE_MS) reasons.push('관측한 지 24시간이 지났습니다.');
    if (input.latestObservedAt && observedAt <= input.latestObservedAt.getTime()) {
        reasons.push('이미 받은 관측보다 오래된 기록입니다.');
    }

    const names = observation.items.map(item => normalizeOfficialBrandName(item.brand));
    const duplicates = [...new Set(observation.items
        .filter((_, index) => names.indexOf(names[index]) !== index)
        .map(item => item.brand))];
    if (duplicates.length > 0) reasons.push(`같은 브랜드가 두 번 있습니다: ${duplicates.join(', ')}`);
    const outOfRange = observation.items.filter(item => (
        !item.paused && (item.rate < RATE_RANGE.min || item.rate > RATE_RANGE.max)
    ));
    if (outOfRange.length > 0) {
        reasons.push(`할인율이 ${RATE_RANGE.min}~${RATE_RANGE.max}% 밖입니다: ${outOfRange
            .map(item => `${item.brand} ${item.rate}%`).join(', ')}`);
    }

    const count = observation.items.length;
    const previous = input.previousBrands;
    if (!previous || previous.length === 0) {
        if (count < FIRST_ITEM_COUNT.min || count > FIRST_ITEM_COUNT.max) {
            reasons.push(`첫 반영 항목 수가 ${FIRST_ITEM_COUNT.min}~${FIRST_ITEM_COUNT.max}개 밖입니다: ${count}개`);
        }
        return reasons;
    }
    if (Math.abs(count - previous.length) > previous.length * ITEM_COUNT_TOLERANCE) {
        reasons.push(`항목 수가 직전 반영본(${previous.length}개)과 ${percent(ITEM_COUNT_TOLERANCE)} 넘게 다릅니다: ${count}개`);
    }
    const observed = new Set(names);
    const previousNames = [...new Set(previous.map(normalizeOfficialBrandName))];
    const retention = previousNames.filter(name => observed.has(name)).length / previousNames.length;
    if (retention < MIN_BRAND_RETENTION) {
        reasons.push(`직전 반영 브랜드 중 ${percent(retention)}만 남았습니다.`);
    }
    return reasons;
}

// Most GoodDeal vouchers can be used up to this amount per payment.
export const GOODDEAL_MAX_USE_AMOUNT = 500_000;
const GOODDEAL_NOTE = '굿딜 상품권은 보통 1회 50만원까지 쓸 수 있고, 행사 상품은 하루 한도가 더 작을 수 있어요. 굿딜 화면에서 한도를 확인하세요.';

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

/** "매일 1회 · 최대 5,000원 · 2026-12-31까지" */
const termsText = (terms: GoodDealTerms) => [
    terms.dailyCount !== undefined && `매일 ${terms.dailyCount}회`,
    terms.maxDiscount !== undefined && `최대 ${won(terms.maxDiscount)}`,
    terms.endsOn !== undefined && `${terms.endsOn}까지`,
].filter(Boolean).join(' · ');

const evidenceText = (item: GoodDealItem) => `${item.brand} ${item.rate}% 할인`;
const evidenceLine = (item: GoodDealItem) => {
    if (item.paused) return `${item.brand} 점검 중`;
    const detail = itemDetail(item);
    const terms = detail?.terms && termsText(detail.terms);
    if (!terms) return evidenceText(item);
    return item.carried && !hasOwnDetail(item)
        ? `${evidenceText(item)} · ${terms} (${kstDate(item.carried.observedAt)} 상세)`
        : `${evidenceText(item)} · ${terms}`;
};

/** The notice lines of an item, kept in the document so that quotes from them can be checked. */
const noticeLines = (item: GoodDealItem) => (itemDetail(item)?.notices ?? [])
    .map(line => `${item.brand} 유의사항 · ${line}`);

const kstDate = (iso: string) => {
    const kst = new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1_000);
    return `${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일`;
};

const hasOwnDetail = (item: GoodDealDetail) => Boolean(item.terms || item.notices);

/** The detail an offer uses, with where it came from. */
const itemDetail = (item: GoodDealItem): (GoodDealDetail & { label: string }) | undefined => {
    if (hasOwnDetail(item)) {
        return { terms: item.terms, notices: item.notices, noticeAnalysis: item.noticeAnalysis, label: '굿딜 상세 화면 기준' };
    }
    if (!item.carried) return undefined;
    return { ...item.carried, label: `${kstDate(item.carried.observedAt)} 굿딜 상세 화면 기준` };
};

/** Built from checked values only; no model-written sentence reaches the user. */
const detailNote = (detail: NonNullable<ReturnType<typeof itemDetail>>) => {
    const terms = detail.terms && termsText(detail.terms);
    const analysis = detail.noticeAnalysis;
    return [
        terms ? `${detail.label} ${terms} 할인이에요.` : '굿딜 상품권은 보통 1회 50만원까지 쓸 수 있어요.',
        analysis?.noStacking && '통신사·카드 등 다른 제휴 할인과 같이 쓸 수 없어요.',
        analysis?.excludedItems.length && `살 수 없는 품목: ${analysis.excludedItems.join(', ')}.`,
        analysis?.excludedStores.length && `일부 매장 제외: ${analysis.excludedStores.join(', ')}.`,
        '상품권 조건은 바뀔 수 있으니 굿딜 화면에서 확인하세요.',
    ].filter(Boolean).join(' ');
};

// The offer ends at the end of its last day in Korea.
const endOfKstDay = (day: string) => new Date(`${day}T23:59:59+09:00`).toISOString();

/** The stored evidence: the upload as received, with one `브랜드 N% 할인` line per item. */
export function goodDealSourceDocument(
    observation: GoodDealObservation,
    gateReasons: string[],
): CollectedPromotionSourceDocument {
    const rawContent = JSON.stringify({
        observedAt: observation.observedAt.toISOString(),
        kakaopayVersion: observation.kakaopayVersion,
        parserVersion: observation.parserVersion,
        items: observation.items,
        structure: observation.structure,
    });
    const responseMetadata: PromotionSourceDocumentMetadata = {
        contentType: 'application/json',
        appObservation: {
            app: 'com.kakaopay.app',
            appVersion: observation.kakaopayVersion,
            parserVersion: observation.parserVersion,
            observedAt: observation.observedAt.toISOString(),
            itemCount: observation.items.length,
            gate: { passed: gateReasons.length === 0, reasons: gateReasons },
        },
    };
    return {
        sourceUrl: GOODDEAL_HOME_URL,
        mediaType: 'application/json',
        rawContent,
        extractedText: observation.items.flatMap(item => [evidenceLine(item), ...noticeLines(item)]).join('\n'),
        contentHash: createHash('sha256').update(rawContent).digest('hex'),
        responseMetadata,
    };
}

/** Brands under maintenance in this observation; their offers are hidden until they return. */
export const pausedGoodDealBrands = (observation: GoodDealObservation) => observation.items
    .filter(item => item.paused)
    .map(item => item.brand);

/** Brands of a stored GoodDeal document, for comparing the next upload against it. */
export function goodDealDocumentBrands(rawContent: string): string[] {
    try {
        const value: unknown = JSON.parse(rawContent);
        if (!isRecord(value) || !Array.isArray(value.items)) return [];
        return value.items.flatMap(item => (
            isRecord(item) && typeof item.brand === 'string' ? [item.brand] : []
        ));
    } catch {
        return [];
    }
}

export const goodDealSourceKey = (brand: string) => `gooddeal:${normalizeOfficialBrandName(brand)}`;

/**
 * One offer per brand, counted in the amount by default. Limits and periods are only on the
 * brand detail screen, which the observer opens for brands at 10% or more (parser v3). With
 * those limits the offer uses them; without, it is capped at one 500,000원 use, the usual voucher
 * limit, and the step notes that event items can carry a smaller daily cap.
 */
export function goodDealPromotions(observation: GoodDealObservation): ParsedPromotion[] {
    return observation.items.filter(item => !item.paused).map(item => {
        const resolved = resolveOfficialBrand(item.brand)!;
        const sourceKey = goodDealSourceKey(item.brand);
        const detail = itemDetail(item);
        const terms = detail?.terms;
        const analysis = detail?.noticeAnalysis;
        // The notice can only lower the per-use amount (see GoodDealNoticeAnalysis).
        const maxUse = Math.min(GOODDEAL_MAX_USE_AMOUNT, analysis?.maxPayment?.amount ?? GOODDEAL_MAX_USE_AMOUNT);
        const defaultCap = Math.floor(maxUse * item.rate / 100);
        return {
            sourceKey,
            evidence: evidenceLine(item),
            autoPublish: true,
            warnings: [],
            semanticScopeLocked: true,
            // Limits go when the rate changes or the last detail read is too old.
            limitsMayLapse: true,
            ...(analysis?.noStacking && {
                fieldEvidence: { 'compatibility.exclusiveWithOtherProviders': [analysis.noStacking.quote] },
            }),
            ...(resolved.discoveredBrand && { discoveredBrand: resolved.discoveredBrand }),
            offer: {
                providerId: GOODDEAL_PROVIDER_ID,
                layer: 'PAY',
                title: evidenceText(item),
                description: detail
                    ? '카카오페이 굿딜 홈의 할인율과 브랜드 상세 화면의 한도·유의사항을 관측했습니다.'
                    : '카카오페이 굿딜 홈에서 관측한 할인율입니다. 상품권의 한도와 기간은 브랜드 상세 화면에만 있어 확인하지 않았습니다.',
                brandIds: [resolved.id],
                categoryIds: [],
                // GoodDeal vouchers are barcodes shown at the counter.
                channels: ['OFFLINE'],
                action: {
                    type: 'PERCENT',
                    value: item.rate,
                    maxBenefit: terms?.maxDiscount !== undefined ? Math.min(terms.maxDiscount, defaultCap) : defaultCap,
                },
                condition: {
                    amountBasis: 'REMAINING_AMOUNT',
                    applicabilityScope: 'STORE_WIDE',
                    calculationMode: 'CALCULABLE',
                    requiredNote: detail ? detailNote(detail) : GOODDEAL_NOTE,
                },
                compatibility: {
                    requiredPayProviderIds: [GOODDEAL_PROVIDER_ID],
                    exclusiveGroup: sourceKey,
                    ...(analysis?.noStacking && { exclusiveWithOtherProviders: true }),
                },
                limitConfig: terms?.dailyCount !== undefined ? { dailyCount: terms.dailyCount } : {},
                ...(terms?.endsOn !== undefined && { endsAt: endOfKstDay(terms.endsOn) }),
                certainty: 'CONFIRMED',
                sourceUrl: GOODDEAL_HOME_URL,
            },
        };
    });
}

// How long limits read on the detail screen are kept while later reads miss them.
const MAX_CARRIED_TERMS_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

type StoredItem = GoodDealDetail & { brand: string; rate: number; carried?: GoodDealItem['carried'] };

const storedItems = (rawContent: string): StoredItem[] => {
    try {
        const value: unknown = JSON.parse(rawContent);
        if (!isRecord(value) || !Array.isArray(value.items)) return [];
        return value.items.filter((item): item is StoredItem => (
            isRecord(item) && typeof item.brand === 'string' && typeof item.rate === 'number'
        ));
    } catch {
        return [];
    }
};

/**
 * Keeps the limits of the last passed observation for brands this upload could not open, as long
 * as the rate is the same, the limits were read within 7 days and the offer has not ended. A changed
 * rate means a different event, so its limits are dropped.
 *
 * @param history Passed observations, newest first.
 */
export function withCarriedGoodDealTerms(
    observation: GoodDealObservation,
    history: Array<{ rawContent: string; observedAt: Date }>,
): GoodDealObservation {
    const last = history[0];
    if (!last) return observation;
    const previous = new Map(storedItems(last.rawContent)
        .map(item => [normalizeOfficialBrandName(item.brand), item]));
    const today = new Date(observation.observedAt.getTime() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10);
    let changed = false;
    const items = observation.items.map(item => {
        if (hasOwnDetail(item) || item.paused) return item;
        const before = previous.get(normalizeOfficialBrandName(item.brand));
        if (!before || before.rate !== item.rate) return item;
        const carried = hasOwnDetail(before)
            ? {
                ...(before.terms && { terms: before.terms }),
                ...(before.notices && { notices: before.notices }),
                ...(before.noticeAnalysis && { noticeAnalysis: before.noticeAnalysis }),
                observedAt: last.observedAt.toISOString(),
            }
            : before.carried;
        if (!carried) return item;
        const age = observation.observedAt.getTime() - new Date(carried.observedAt).getTime();
        if (age > MAX_CARRIED_TERMS_AGE_MS) return item;
        if (carried.terms?.endsOn !== undefined && carried.terms.endsOn < today) return item;
        changed = true;
        return { ...item, carried };
    });
    return changed ? { ...observation, items } : observation;
}
