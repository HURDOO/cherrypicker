import { describe, expect, it } from 'vitest';
import {
    withCarriedGoodDealTerms,
    checkGoodDealGate,
    goodDealPromotions,
    goodDealSourceDocument,
    parseGoodDealUpload,
    type GoodDealObservation,
} from './gooddeal-observation';

const now = new Date('2026-10-20T00:00:00.000Z');

const brands = (count: number, prefix = '브랜드') =>
    Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);

const observation = (
    names: string[],
    overrides: Partial<GoodDealObservation> = {},
): GoodDealObservation => ({
    observedAt: new Date('2026-10-19T23:30:00.000Z'),
    kakaopayVersion: '26.8.10',
    parserVersion: 2,
    items: names.map(brand => ({ brand, rate: 5 })),
    structure: [],
    ...overrides,
});

describe('parseGoodDealUpload', () => {
    const upload = {
        observedAt: '2026-10-20T08:30:00+09:00',
        kakaopayVersion: '26.8.10',
        parserVersion: 2,
        status: 'ok',
        reason: null,
        itemCount: 1,
        items: [{ brand: ' 투썸플레이스 ', rate: 20, boosted: false, isNew: false }],
        structure: ['items=124 badgeNodes=0', '113x <10 Button{t=I,x.chromeRole=button}'],
    };

    it('keeps the brands, rates and text-free structure of a successful observation', () => {
        expect(parseGoodDealUpload(upload)).toEqual({
            observedAt: new Date('2026-10-19T23:30:00.000Z'),
            kakaopayVersion: '26.8.10',
            parserVersion: 2,
            items: [{ brand: '투썸플레이스', rate: 20 }],
            structure: upload.structure,
        });
    });

    it('reads a `점검 중` name as the brand under maintenance', () => {
        const items = parseGoodDealUpload({
            ...upload,
            items: [
                { brand: '점검 중 롯데리아', rate: 5 },
                { brand: '점검중 세븐일레븐', rate: 3 },
                { brand: '투썸플레이스', rate: 20 },
            ],
        }).items;
        expect(items).toEqual([
            { brand: '롯데리아', rate: 5, paused: true },
            { brand: '세븐일레븐', rate: 3, paused: true },
            { brand: '투썸플레이스', rate: 20 },
        ]);
        expect(() => parseGoodDealUpload({ ...upload, items: [{ brand: '점검 중', rate: 5 }] }))
            .toThrow('할인 항목 형식');
    });

    it('keeps the detail-screen limits of a v3 observation as numbers only', () => {
        const v3 = {
            ...upload,
            parserVersion: 3,
            items: [
                { brand: '파리바게뜨', rate: 20, terms: { maxDiscount: 5_000, dailyCount: 1, endsOn: '2026-12-31' } },
                { brand: '투썸플레이스', rate: 20, terms: {} },
                { brand: '노랑통닭', rate: 3 },
            ],
        };
        expect(parseGoodDealUpload(v3).items).toEqual([
            { brand: '파리바게뜨', rate: 20, terms: { maxDiscount: 5_000, dailyCount: 1, endsOn: '2026-12-31' } },
            { brand: '투썸플레이스', rate: 20 },
            { brand: '노랑통닭', rate: 3 },
        ]);
        const withTerms = (terms: unknown, parserVersion = 3) => () => parseGoodDealUpload({
            ...upload,
            parserVersion,
            items: [{ brand: '파리바게뜨', rate: 20, terms }],
        });
        expect(withTerms({ maxDiscount: 5_000 }, 2)).toThrow('파서 v3');
        expect(withTerms({ note: '매일 1회 최대 5천원 할인' })).toThrow('상세 한도');
        expect(withTerms({ maxDiscount: '5천원' })).toThrow('상세 한도');
        expect(withTerms({ maxDiscount: 600_000 })).toThrow('상세 한도');
        expect(withTerms({ dailyCount: 0 })).toThrow('상세 한도');
        expect(withTerms({ endsOn: '2026-02-30' })).toThrow('상세 한도');
        expect(withTerms('최대 5천원')).toThrow('상세 한도');
    });

    it('rejects failed observations, personal markers and structure lines with text', () => {
        expect(() => parseGoodDealUpload({ ...upload, status: 'failed' }))
            .toThrow('성공한 관측만');
        expect(() => parseGoodDealUpload({
            ...upload,
            items: [{ brand: '홍길동님을 위한 추천', rate: 5 }],
        })).toThrow('개인 표시');
        expect(() => parseGoodDealUpload({ ...upload, structure: ['투썸플레이스 20% 할인'] }))
            .toThrow('구조 요약');
        expect(parseGoodDealUpload({ ...upload, structure: ['1x 10+ View{t=혜택}'] }).structure)
            .toEqual(['1x 10+ View{t=혜택}']);
    });
});

describe('checkGoodDealGate', () => {
    it('accepts a first observation of a plausible size and a small weekly change', () => {
        const first = brands(108);
        expect(checkGoodDealGate(observation(first), { now })).toEqual([]);
        expect(checkGoodDealGate(
            observation([...first.slice(1), '새 브랜드', '또 새 브랜드']),
            { now, previousBrands: first },
        )).toEqual([]);
    });

    it('holds observations that look like a broken parser', () => {
        const previous = brands(108);
        expect(checkGoodDealGate(observation(brands(20)), { now })).toEqual([
            '첫 반영 항목 수가 50~300개 밖입니다: 20개',
        ]);
        expect(checkGoodDealGate(
            observation([...previous, ...brands(14, '추천')]),
            { now, previousBrands: previous },
        )).toEqual(['항목 수가 직전 반영본(108개)과 10% 넘게 다릅니다: 122개']);
        expect(checkGoodDealGate(
            observation([...brands(100), ...brands(8, '다른')]),
            { now, previousBrands: previous },
        )).toEqual(['직전 반영 브랜드 중 93%만 남았습니다.']);
        expect(checkGoodDealGate(
            observation([...previous.slice(0, 107), '브랜드 1']),
            { now, previousBrands: previous },
        )).toEqual(['같은 브랜드가 두 번 있습니다: 브랜드 1']);
    });

    it('counts brands under maintenance as still listed', () => {
        // 2026-10-27: seven Lotte group brands showed `점검 중` among 110 items.
        const previous = brands(110);
        const paused = observation(previous, {
            items: previous.map((brand, index) => (
                index < 7 ? { brand, rate: 0, paused: true as const } : { brand, rate: 5 }
            )),
        });
        expect(checkGoodDealGate(paused, { now, previousBrands: previous })).toEqual([]);
    });

    it('holds unknown parsers, odd rates and observations out of order or out of time', () => {
        const names = brands(108);
        const odd = observation(names, {
            parserVersion: 1,
            items: names.map((brand, index) => ({ brand, rate: index === 0 ? 80 : 5 })),
        });
        expect(checkGoodDealGate(odd, { now })).toEqual([
            '알 수 없는 파서 버전입니다: v1',
            '할인율이 1~50% 밖입니다: 브랜드1 80%',
        ]);
        expect(checkGoodDealGate(observation(names, {
            observedAt: new Date('2026-10-20T00:10:00.000Z'),
        }), { now })).toEqual(['관측 시각이 미래입니다.']);
        expect(checkGoodDealGate(observation(names, {
            observedAt: new Date('2026-10-18T23:00:00.000Z'),
        }), { now })).toEqual(['관측한 지 24시간이 지났습니다.']);
        expect(checkGoodDealGate(observation(names), {
            now,
            latestObservedAt: new Date('2026-10-19T23:30:00.000Z'),
        })).toEqual(['이미 받은 관측보다 오래된 기록입니다.']);
    });
});

describe('goodDealPromotions', () => {
    it('publishes each brand as an offline discount counted by default, capped at one 500,000원 use', () => {
        const [twosome, unknown] = goodDealPromotions(observation(['투썸플레이스', '노랑통닭']));
        expect(twosome).toMatchObject({
            sourceKey: 'gooddeal:투썸플레이스',
            evidence: '투썸플레이스 5% 할인',
            autoPublish: true,
            offer: {
                providerId: 'kakaopay-gooddeal',
                brandIds: ['twosome'],
                channels: ['OFFLINE'],
                action: { type: 'PERCENT', value: 5, maxBenefit: 25_000 },
                condition: {
                    applicabilityScope: 'STORE_WIDE',
                    calculationMode: 'CALCULABLE',
                },
                certainty: 'CONFIRMED',
                compatibility: { requiredPayProviderIds: ['kakaopay-gooddeal'] },
            },
        });
        expect(twosome.discoveredBrand).toBeUndefined();
        expect(unknown.discoveredBrand).toMatchObject({ name: '노랑통닭', categoryId: 'food' });
        expect(unknown.offer.brandIds).toEqual([unknown.discoveredBrand!.id]);
    });

    // 2026-12-02: 파리바게뜨 20% was published as up to 100,000원 with no daily limit.
    it('uses the detail-screen limits when the observer read them', () => {
        const [paris, twosome] = goodDealPromotions(observation([], {
            parserVersion: 3,
            items: [
                { brand: '파리바게뜨', rate: 20, terms: { maxDiscount: 5_000, dailyCount: 1, endsOn: '2026-12-31' } },
                { brand: '투썸플레이스', rate: 20 },
            ],
        }));
        expect(paris).toMatchObject({
            evidence: '파리바게뜨 20% 할인 · 매일 1회 · 최대 5,000원 · 2026-12-31까지',
            offer: {
                title: '파리바게뜨 20% 할인',
                action: { type: 'PERCENT', value: 20, maxBenefit: 5_000 },
                limitConfig: { dailyCount: 1 },
                endsAt: '2026-12-31T14:59:59.000Z',
                condition: { requiredNote: expect.stringContaining('매일 1회 · 최대 5,000원 · 2026-12-31까지') },
            },
        });
        expect(twosome.offer).toMatchObject({ action: { maxBenefit: 100_000 }, limitConfig: {} });
        expect(twosome.offer.endsAt).toBeUndefined();
        expect(twosome.offer.condition.requiredNote).toContain('1회 50만원');
    });

    it('never raises the cap above one 500,000원 use', () => {
        const [offer] = goodDealPromotions(observation([], {
            parserVersion: 3,
            items: [{ brand: '파리바게뜨', rate: 5, terms: { maxDiscount: 100_000 } }],
        }));
        expect(offer.offer.action.maxBenefit).toBe(25_000);
    });

    it('publishes nothing for a brand under maintenance and records it as such', () => {
        const paused = observation([], {
            items: [{ brand: '롯데리아', rate: 5, paused: true }, { brand: '투썸플레이스', rate: 20 }],
        });
        expect(goodDealPromotions(paused).map(promotion => promotion.sourceKey))
            .toEqual(['gooddeal:투썸플레이스']);
        expect(goodDealSourceDocument(paused, []).extractedText)
            .toBe('롯데리아 점검 중\n투썸플레이스 20% 할인');
    });

    it('stores each item as an evidence line next to the gate result', () => {
        const document = goodDealSourceDocument(observation(['투썸플레이스']), ['보류 이유']);
        expect(document.extractedText).toBe('투썸플레이스 5% 할인');
        expect(document.responseMetadata.appObservation).toMatchObject({
            parserVersion: 2,
            itemCount: 1,
            gate: { passed: false, reasons: ['보류 이유'] },
        });
        expect(goodDealSourceDocument(observation(['투썸플레이스']), []).contentHash)
            .toBe(document.contentHash);
    });
});

describe('withCarriedGoodDealTerms', () => {
    const terms = { maxDiscount: 5_000, dailyCount: 1, endsOn: '2026-12-31' };
    const read = new Date('2026-12-02T00:00:00.000Z');
    const history = [{
        observedAt: read,
        rawContent: JSON.stringify({ items: [{ brand: '세븐일레븐', rate: 20, terms }, { brand: '투썸플레이스', rate: 5 }] }),
    }];
    const next = (observedAt: string, rate = 20) => observation([], {
        observedAt: new Date(observedAt),
        parserVersion: 3,
        items: [{ brand: '세븐일레븐', rate }, { brand: '투썸플레이스', rate: 5 }],
    });

    it('keeps the last limits while the rate is the same', () => {
        const [seven, twosome] = withCarriedGoodDealTerms(next('2026-12-03T00:00:00.000Z'), history).items;
        expect(seven.carried).toEqual({ terms, observedAt: read.toISOString() });
        expect(twosome.carried).toBeUndefined();
        expect(goodDealPromotions(observation([], { items: [seven] }))[0]).toMatchObject({
            evidence: '세븐일레븐 20% 할인 · 매일 1회 · 최대 5,000원 · 2026-12-31까지 (12월 2일 상세)',
            offer: { action: { maxBenefit: 5_000 }, limitConfig: { dailyCount: 1 } },
        });
    });

    it('drops them after a rate change, seven days or the last day of the offer', () => {
        const carried = (value: GoodDealObservation, past = history) => withCarriedGoodDealTerms(value, past).items[0].carried;
        expect(carried(next('2026-12-03T00:00:00.000Z', 15))).toBeUndefined();
        expect(carried(next('2026-12-09T01:00:00.000Z'))).toBeUndefined();
        expect(carried(next('2026-12-09T00:00:00.000Z'))).toBeDefined();
        const ending = [{ ...history[0], rawContent: history[0].rawContent.replace('2026-12-31', '2026-12-02') }];
        expect(carried(next('2026-12-02T14:00:00.000Z'), ending)).toBeDefined();
        expect(carried(next('2026-12-02T15:00:00.000Z'), ending)).toBeUndefined();
        expect(carried(next('2026-12-03T00:00:00.000Z'), [])).toBeUndefined();
    });
});
