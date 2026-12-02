import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/db/schema';
import type { GoodDealObservation, GoodDealTerms } from './gooddeal-observation';
import type { GoodDealNoticeAnalysis } from './gooddeal-notices';

interface MigrationJournal {
    entries: Array<{ tag: string }>;
}

const sqlite = new Database(':memory:');
const integrationDb = drizzle(sqlite, { schema });
let collector: typeof import('./promotion-collector');

const applyMigrations = () => {
    const journal = JSON.parse(
        readFileSync(resolve('drizzle/meta/_journal.json'), 'utf8'),
    ) as MigrationJournal;
    journal.entries.forEach(entry => {
        sqlite.exec(readFileSync(resolve('drizzle', `${entry.tag}.sql`), 'utf8')
            .replaceAll('--> statement-breakpoint', ''));
    });
    sqlite.pragma('foreign_keys = ON');
};

const brands = Array.from({ length: 60 }, (_, index) => `굿딜 브랜드 ${index + 1}`);
const [eventBrand, otherEvent] = brands;
const day = (dayOfMonth: number) => new Date(Date.UTC(2026, 11, dayOfMonth, 0, 0));
const observation = (
    observedAt: Date,
    parserVersion: number,
    events: Record<string, {
        rate: number;
        terms?: GoodDealTerms;
        notices?: string[];
        noticeAnalysis?: GoodDealNoticeAnalysis;
    }> = {},
): GoodDealObservation => ({
    observedAt,
    kakaopayVersion: '26.11.0',
    parserVersion,
    items: brands.map(brand => {
        const event = events[brand];
        return event ? { brand, ...event } : { brand, rate: 5 };
    }),
    structure: ['items=60 badgeNodes=0'],
});
const ingest = (value: GoodDealObservation) => collector.ingestGoodDealObservation(value, {
    now: new Date(value.observedAt.getTime() + 60 * 60 * 1_000),
});
const offerOf = (brand: string) => integrationDb.select().from(schema.promotionOffers)
    .where(eq(schema.promotionOffers.providerId, 'kakaopay-gooddeal'))
    .all()
    .find(offer => offer.brandIds.length === 1 && offer.title.startsWith(`${brand} `));
const terms = { maxDiscount: 5_000, dailyCount: 1, endsOn: '2026-12-31' };
const noStackingLine = '제휴 할인(카드, 통신사, 기타 제휴 행사 등)/ 매장 할인 행사/ 기타 온라인 쿠폰 사용 등은 중복 적용 불가합니다.';
const notices = [noStackingLine];
const noticeAnalysis: GoodDealNoticeAnalysis = {
    noticeHash: 'notice-hash',
    provider: 'openai',
    noStacking: { quote: noStackingLine },
    excludedItems: [],
    excludedStores: [],
};
const limited = {
    status: 'PUBLISHED',
    action: { value: 20, maxBenefit: 5_000 },
    limitConfig: { dailyCount: 1 },
    endsAt: new Date('2026-12-31T14:59:59.000Z'),
    condition: { calculationMode: 'CALCULABLE' },
};

beforeAll(async () => {
    applyMigrations();
    integrationDb.insert(schema.categories).values([{ id: 'etc', name: '기타', sortOrder: 0 }]).run();
    integrationDb.insert(schema.promotionProviders).values([{
        id: 'kakaopay-gooddeal',
        name: '카카오페이 굿딜',
        kind: 'GOODDEAL',
        sourceUrl: 'https://good-deal-web.kakaopay.com/home/all',
        isActive: true,
        sortOrder: 0,
    }]).run();
    vi.doMock('@/db', () => ({ db: integrationDb, sqlite, databasePath: ':memory:' }));
    collector = await import('./promotion-collector');
});

// 2026-12-02: a 20% GoodDeal brand limited to 5,000원 once a day was published as up to 100,000원.
describe('GoodDeal detail-screen limits', () => {
    it('replace the default cap, stay while the rate holds and go without review when it changes', () => {
        expect(ingest(observation(day(1), 2, {
            [eventBrand]: { rate: 20 },
            [otherEvent]: { rate: 20 },
        }))).toMatchObject({ status: 'applied', published: 60 });
        expect(offerOf(eventBrand)).toMatchObject({ action: { maxBenefit: 100_000 }, limitConfig: {} });

        expect(ingest(observation(day(2), 3, {
            [eventBrand]: { rate: 20, terms },
            [otherEvent]: { rate: 20, terms, notices, noticeAnalysis },
        }))).toMatchObject({ status: 'applied', reviewRequired: 0 });
        expect(offerOf(eventBrand)).toMatchObject(limited);
        expect(offerOf(otherEvent)).toMatchObject({
            ...limited,
            compatibility: { exclusiveWithOtherProviders: true },
        });
        expect(offerOf(eventBrand)?.compatibility.exclusiveWithOtherProviders).toBeUndefined();

        // The detail read failed: same rate, so yesterday's limits stay.
        expect(ingest(observation(day(3), 3, {
            [eventBrand]: { rate: 20 },
            [otherEvent]: { rate: 20 },
        }))).toMatchObject({ status: 'applied', reviewRequired: 0 });
        expect(offerOf(eventBrand)).toMatchObject(limited);
        expect(offerOf(eventBrand)?.condition.requiredNote).toContain('12월 2일 굿딜 상세 화면 기준');
        expect(offerOf(otherEvent)?.compatibility.exclusiveWithOtherProviders).toBe(true);

        // A new rate is a new event, so its limits are unknown until the next read.
        expect(ingest(observation(day(4), 3, {
            [eventBrand]: { rate: 20 },
            [otherEvent]: { rate: 15 },
        }))).toMatchObject({ status: 'applied', reviewRequired: 0 });
        expect(offerOf(otherEvent)).toMatchObject({
            status: 'PUBLISHED',
            action: { value: 15, maxBenefit: 75_000 },
            limitConfig: {},
        });
        expect(offerOf(otherEvent)?.endsAt ?? null).toBeNull();
        expect(offerOf(otherEvent)?.compatibility.exclusiveWithOtherProviders).toBeUndefined();
        expect(offerOf(eventBrand)).toMatchObject(limited);

        // Limits read on 12월 2일 are not kept past seven days.
        expect(ingest(observation(day(10), 3, {
            [eventBrand]: { rate: 20 },
            [otherEvent]: { rate: 15 },
        }))).toMatchObject({ status: 'applied', reviewRequired: 0 });
        expect(offerOf(eventBrand)).toMatchObject({ status: 'PUBLISHED', action: { maxBenefit: 100_000 }, limitConfig: {} });
    });
});
