import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '@/db/schema';
import {
    applyGoodDealBrandLinks,
    buildGoodDealBrandLinkBundle,
    goodDealIdFromPayweb,
    parseGoodDealBrandLinkBundle,
    resolveGoodDealShareLink,
    saveGoodDealBrandLink,
} from './gooddeal-brand-links';

const SEVEN = 'brd-6a62c889-d0cc4e-54edb880c2';
const GS = 'brd-685508a2-a54346-1719b43b73';
// The address KakaoPay's seven-eleven share link redirected to on 2026-12-02.
const PAYWEB = 'https://link.kakaopay.com/u/payweb?url=https%3A%2F%2Fgood-deal-web.kakaopay.com%2Fpayment%2F' +
    `${SEVEN}%3FappType%3DKAKAOPAY%26back_funnel%3DHOME%26isAuth%3Dfalse%26lockStatus%3Dfalse%26t_ch%3Dgooddeal-share` +
    '&bg_color=bg_grey&navigation=hide&version=1218110952';

function freshDb() {
    const sqlite = new Database(':memory:');
    const journal = JSON.parse(readFileSync(resolve('drizzle/meta/_journal.json'), 'utf8')) as {
        entries: Array<{ tag: string }>;
    };
    journal.entries.forEach(entry => {
        sqlite.exec(readFileSync(resolve('drizzle', `${entry.tag}.sql`), 'utf8')
            .replaceAll('--> statement-breakpoint', ''));
    });
    sqlite.pragma('foreign_keys = ON');
    const database = drizzle(sqlite, { schema });
    database.insert(schema.categories).values({ id: 'convenience', name: '편의점' }).onConflictDoNothing().run();
    ['seveneleven', 'gs25', 'cu'].forEach(id => {
        database.insert(schema.brands).values({ id, name: id, categoryId: 'convenience' }).onConflictDoNothing().run();
    });
    return database;
}

const link = (brandId: string, goodDealId: string) => ({ brandId, goodDealId, verifiedAt: '2026-12-02T06:40:00.000Z' });

describe('GoodDeal share links', () => {
    it('reads the id from the payweb address a share link redirects to', () => {
        expect(goodDealIdFromPayweb(PAYWEB)).toBe(SEVEN);
        expect(goodDealIdFromPayweb(PAYWEB.replace('good-deal-web.kakaopay.com', 'evil.example'))).toBeNull();
        expect(goodDealIdFromPayweb(PAYWEB.replace('%2Fpayment%2F', '%2Fbrand%2F'))).toBeNull();
        expect(goodDealIdFromPayweb(PAYWEB.replace('link.kakaopay.com', 'link.kakaopay.com.evil.example'))).toBeNull();
    });

    it('follows the share link without its referral query and stays on link.kakaopay.com', async () => {
        const fetcher = vi.fn(async () => new Response(null, { status: 307, headers: { location: PAYWEB } }));
        await expect(resolveGoodDealShareLink('https://link.kakaopay.com/_/5IGm-Jz?referral=abc', fetcher as typeof fetch))
            .resolves.toBe(SEVEN);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect((fetcher.mock.calls[0] as unknown[])[0]).toBe('https://link.kakaopay.com/_/5IGm-Jz');

        const away = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }));
        await expect(resolveGoodDealShareLink('https://link.kakaopay.com/_/x', away as typeof fetch)).rejects.toThrow('예상하지 못한');
        await expect(resolveGoodDealShareLink('https://evil.example/_/x')).rejects.toThrow('공유 링크');
    });
});

describe('GoodDeal brand id store and sync', () => {
    let database: ReturnType<typeof freshDb>;
    beforeEach(() => {
        database = freshDb();
    });

    it('saves ids locally and refuses unknown brands, bad ids and an id on two brands', () => {
        saveGoodDealBrandLink(database, link('seveneleven', SEVEN));
        expect(() => saveGoodDealBrandLink(database, link('nope', GS))).toThrow('공용 브랜드');
        expect(() => saveGoodDealBrandLink(database, link('gs25', 'brd-guess'))).toThrow('형식');
        expect(() => saveGoodDealBrandLink(database, link('gs25', SEVEN))).toThrow('이미');
        expect(buildGoodDealBrandLinkBundle(database).items).toEqual([link('seveneleven', SEVEN)]);
    });

    it('applies a bundle, reports missing brands, and keeps ids the bundle leaves out', () => {
        saveGoodDealBrandLink(database, link('cu', 'brd-551439c5-7b2c-44f1-b97c-a8d8d3367da7'));
        const bundle = parseGoodDealBrandLinkBundle(JSON.parse(JSON.stringify({
            version: 1,
            items: [link('seveneleven', SEVEN), link('gs25', GS), link('official_missing', 'brd-1e802db7-f8f5-4b83-ab46-d2fb11d7f22b')],
        })));

        const preview = applyGoodDealBrandLinks(database, bundle, { dryRun: true });
        expect(preview).toMatchObject({ dryRun: true, added: ['seveneleven', 'gs25'], missingBrands: ['official_missing'] });
        expect(buildGoodDealBrandLinkBundle(database).items).toHaveLength(1);

        applyGoodDealBrandLinks(database, bundle);
        expect(applyGoodDealBrandLinks(database, bundle)).toMatchObject({ added: [], updated: [], unchanged: 2 });
        expect(buildGoodDealBrandLinkBundle(database).items.map(item => item.brandId)).toEqual(['cu', 'gs25', 'seveneleven']);

        // Swapping two ids in one bundle passes the unique index.
        const swapped = applyGoodDealBrandLinks(database, { version: 1, items: [link('seveneleven', GS), link('gs25', SEVEN)] });
        expect(swapped.updated).toEqual(['seveneleven', 'gs25']);
        // Taking an id another brand keeps is refused.
        expect(() => applyGoodDealBrandLinks(database, { version: 1, items: [link('cu', GS)] })).toThrow('다른 브랜드');
    });

    it('rejects malformed bundles', () => {
        expect(() => parseGoodDealBrandLinkBundle({ version: 2, items: [] })).toThrow('버전');
        expect(() => parseGoodDealBrandLinkBundle({ version: 1, items: [link('gs25', 'kakaopay://x')] })).toThrow('항목');
        expect(() => parseGoodDealBrandLinkBundle({ version: 1, items: [link('gs25', GS), link('cu', GS)] })).toThrow('두 번');
    });
});
