import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '@/db/schema';
import { brands, goodDealBrandLinks } from '@/db/schema';
import { HttpError } from '@/lib/http-error';
import { isGoodDealId } from '@/utils/paymentAppLinks';

/**
 * KakaoPay GoodDeal brand ids for the pay button (docs/kakaopay-gooddeal-observation.md).
 * Ids only come from links KakaoPay's own share button made: a guessed GoodDeal link logged the
 * user out of KakaoPay on 2026-12-02. They are added on the Mac and sent to production with
 * `npm run catalog:sync -- gooddeal-links`.
 */

type Db = BetterSQLite3Database<typeof schema>;

export interface GoodDealBrandLink {
    brandId: string;
    goodDealId: string;
    /** When the share link was resolved, ISO 8601. */
    verifiedAt: string;
}

export interface GoodDealBrandLinkBundle {
    version: 1;
    items: GoodDealBrandLink[];
}

const SHARE_HOST = 'link.kakaopay.com';
const GOODDEAL_HOST = 'good-deal-web.kakaopay.com';
const PAYMENT_PATH = /^\/payment\/([^/]+)\/?$/;
const MAX_REDIRECTS = 3;
const MAX_ITEMS = 500;
const REQUEST_TIMEOUT_MS = 10_000;

const badRequest = (message: string) => new HttpError(400, message);

/** The GoodDeal id in a `link.kakaopay.com/u/payweb?url=<GoodDeal payment page>` address, or null. */
export function goodDealIdFromPayweb(address: string): string | null {
    let url: URL;
    try {
        url = new URL(address);
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' || url.hostname !== SHARE_HOST || url.pathname !== '/u/payweb') return null;
    const target = url.searchParams.get('url');
    if (!target) return null;
    let page: URL;
    try {
        page = new URL(target);
    } catch {
        return null;
    }
    if (page.protocol !== 'https:' || page.hostname !== GOODDEAL_HOST) return null;
    const id = PAYMENT_PATH.exec(page.pathname)?.[1];
    return id && isGoodDealId(id) ? id : null;
}

/**
 * Follows a KakaoPay share link (`https://link.kakaopay.com/_/…`) without opening any app and
 * returns the GoodDeal id it points at. The query and fragment, which carry the share-reward
 * referral, are dropped before the request.
 */
export async function resolveGoodDealShareLink(
    shareLink: string,
    fetcher: typeof fetch = fetch,
): Promise<string> {
    const start = new URL(shareLink.trim());
    if (start.protocol !== 'https:' || start.hostname !== SHARE_HOST) {
        throw new Error(`카카오페이 공유 링크(https://${SHARE_HOST}/…)가 아닙니다.`);
    }
    let current = `${start.origin}${start.pathname}`;
    for (let step = 0; step <= MAX_REDIRECTS; step++) {
        const direct = goodDealIdFromPayweb(current);
        if (direct) return direct;
        const response = await fetcher(current, {
            redirect: 'manual',
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const location = response.headers.get('location');
        if (response.status < 300 || response.status >= 400 || !location) {
            throw new Error(`공유 링크가 굿딜 결제 화면으로 이동하지 않았습니다(HTTP ${response.status}).`);
        }
        const next = new URL(location, current);
        if (next.protocol !== 'https:' || next.hostname !== SHARE_HOST) {
            throw new Error(`공유 링크가 예상하지 못한 주소(${next.hostname})로 이동했습니다.`);
        }
        current = next.toString();
    }
    throw new Error('공유 링크의 이동 횟수가 너무 많습니다.');
}

/** Stores one id on the local DB, replacing the brand's previous id. */
export function saveGoodDealBrandLink(database: Db, link: GoodDealBrandLink) {
    if (!isGoodDealId(link.goodDealId)) throw new Error(`굿딜 ID 형식이 아닙니다: ${link.goodDealId}`);
    const brand = database.select({ id: brands.id }).from(brands)
        .where(and(eq(brands.id, link.brandId), isNull(brands.userId))).get();
    if (!brand) throw new Error(`공용 브랜드가 없습니다: ${link.brandId}`);
    const owner = database.select().from(goodDealBrandLinks)
        .where(eq(goodDealBrandLinks.goodDealId, link.goodDealId)).get();
    if (owner && owner.brandId !== link.brandId) {
        throw new Error(`이 굿딜 ID는 이미 ${owner.brandId} 브랜드에 있습니다.`);
    }
    const values = { ...link, verifiedAt: new Date(link.verifiedAt) };
    database.insert(goodDealBrandLinks).values(values)
        .onConflictDoUpdate({ target: goodDealBrandLinks.brandId, set: values })
        .run();
}

export function buildGoodDealBrandLinkBundle(database: Db): GoodDealBrandLinkBundle {
    const rows = database.select().from(goodDealBrandLinks).orderBy(goodDealBrandLinks.brandId).all();
    return {
        version: 1,
        items: rows.map(row => ({
            brandId: row.brandId,
            goodDealId: row.goodDealId,
            verifiedAt: row.verifiedAt.toISOString(),
        })),
    };
}

export function parseGoodDealBrandLinkBundle(value: unknown): GoodDealBrandLinkBundle {
    if (!value || typeof value !== 'object') throw badRequest('굿딜 브랜드 ID 묶음이 아닙니다.');
    const record = value as Record<string, unknown>;
    if (record.version !== 1) throw badRequest('굿딜 브랜드 ID 묶음 버전이 맞지 않습니다.');
    if (!Array.isArray(record.items) || record.items.length > MAX_ITEMS) {
        throw badRequest('굿딜 브랜드 ID 목록이 올바르지 않습니다.');
    }
    const items = record.items.map(item => {
        const row = (item ?? {}) as Record<string, unknown>;
        if (
            typeof row.brandId !== 'string' || !row.brandId || row.brandId.length > 200 ||
            typeof row.goodDealId !== 'string' || !isGoodDealId(row.goodDealId) ||
            typeof row.verifiedAt !== 'string' || Number.isNaN(new Date(row.verifiedAt).getTime())
        ) {
            throw badRequest('굿딜 브랜드 ID 항목이 올바르지 않습니다.');
        }
        return { brandId: row.brandId, goodDealId: row.goodDealId, verifiedAt: row.verifiedAt };
    });
    const unique = (values: string[]) => new Set(values).size === values.length;
    if (!unique(items.map(item => item.brandId)) || !unique(items.map(item => item.goodDealId))) {
        throw badRequest('같은 브랜드나 굿딜 ID가 두 번 들어 있습니다.');
    }
    return { version: 1, items };
}

export interface GoodDealBrandLinkResult {
    dryRun: boolean;
    added: string[];
    updated: string[];
    unchanged: number;
    /** Brands the target has no public row for; nothing is stored for them. */
    missingBrands: string[];
}

/**
 * Adds or updates the bundle's ids. Ids missing from the bundle stay, so a partial bundle never
 * removes a working link. Brands the target does not have are reported and skipped.
 */
export function applyGoodDealBrandLinks(
    database: Db,
    bundle: GoodDealBrandLinkBundle,
    options: { dryRun?: boolean } = {},
): GoodDealBrandLinkResult {
    const dryRun = Boolean(options.dryRun);
    return database.transaction(tx => {
        const brandIds = bundle.items.map(item => item.brandId);
        const existingBrands = new Set(brandIds.length === 0 ? [] : tx.select({ id: brands.id }).from(brands)
            .where(and(inArray(brands.id, brandIds), isNull(brands.userId))).all().map(row => row.id));
        const current = new Map(tx.select().from(goodDealBrandLinks).all().map(row => [row.brandId, row]));
        const result: GoodDealBrandLinkResult = { dryRun, added: [], updated: [], unchanged: 0, missingBrands: [] };
        const stored = bundle.items.filter(item => {
            if (existingBrands.has(item.brandId)) return true;
            result.missingBrands.push(item.brandId);
            return false;
        });
        // An id may move between brands only when its old brand gets a new id in the same bundle.
        const finalOwner = new Map([...current.values()].map(row => [row.goodDealId, row.brandId]));
        stored.forEach(item => {
            const before = current.get(item.brandId);
            if (before) finalOwner.delete(before.goodDealId);
        });
        stored.forEach(item => {
            const owner = finalOwner.get(item.goodDealId);
            if (owner && owner !== item.brandId) {
                throw badRequest(`굿딜 ID가 이미 다른 브랜드(${owner})에 있습니다.`);
            }
            finalOwner.set(item.goodDealId, item.brandId);
        });
        stored.forEach(item => {
            const before = current.get(item.brandId);
            if (before?.goodDealId === item.goodDealId) {
                result.unchanged++;
                return;
            }
            (before ? result.updated : result.added).push(item.brandId);
        });
        if (!dryRun) {
            // Old rows whose id moves are updated first so the unique index never sees a duplicate.
            const changed = stored.filter(item => current.get(item.brandId)?.goodDealId !== item.goodDealId);
            changed.forEach(item => {
                tx.delete(goodDealBrandLinks).where(eq(goodDealBrandLinks.brandId, item.brandId)).run();
            });
            changed.forEach(item => {
                tx.insert(goodDealBrandLinks).values({ ...item, verifiedAt: new Date(item.verifiedAt) }).run();
            });
        }
        return result;
    });
}
