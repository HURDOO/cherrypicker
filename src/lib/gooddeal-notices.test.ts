import { describe, expect, it, vi } from 'vitest';
import {
    goodDealNoticeHash,
    isNoticeList,
    validateGoodDealNoticeOutput,
    withGoodDealNoticeAnalysis,
    type GoodDealNoticeAnalysis,
} from './gooddeal-notices';
import { goodDealPromotions, type GoodDealObservation } from './gooddeal-observation';

// Brand notices read on the device on 2026-12-02.
const happyconNotices = [
    '최대 결제 금액은 50만원입니다.',
    '제휴 할인(카드, 통신사, 기타 제휴 행사 등)/ 매장 할인 행사/ 기타 온라인 쿠폰 사용 등은 중복 적용 불가합니다.',
    '현금 교환 및 부분 취소 불가합니다.',
    '공항, 백화점, 휴게소 등 일부 매장에서는 사용이 제한될 수 있습니다.',
];
const sevenElevenNotices = [
    '1회 최대 결제 가능 금액은 50만원 입니다.',
    '전국 세븐일레븐에서 사용 가능합니다. (휴게소, 리조트 등 일부 특수 매장 사용 불가)',
    '구매 불가 품목 : 서비스 및 수탁 상품 (실물 상품권, 편의점 캐시, 복권, 담배, 교통카드 충전, 택배 등)',
    'L.POINT 적용 및 통신사 할인(일부) 가능합니다.',
];
const provider = { id: 'openai', model: 'test-model' };

const output = (overrides: Record<string, unknown> = {}) => ({
    stacking: { status: 'NOT_STATED', quote: '' },
    maxPayment: { amount: null, quote: '' },
    excludedItems: [],
    excludedStores: [],
    ...overrides,
});

describe('isNoticeList', () => {
    it('takes public terms lines and refuses personal data, codes and timers', () => {
        expect(isNoticeList(happyconNotices)).toBe(true);
        expect(isNoticeList(sevenElevenNotices)).toBe(true);
        expect(isNoticeList(['충전계좌 은행 1234, 변경하기'])).toBe(false);
        expect(isNoticeList(['홍길동님 전용 혜택'])).toBe(false);
        expect(isNoticeList(['결제 코드 1234-5678-9012'])).toBe(false);
        expect(isNoticeList(['02:58'])).toBe(false);
        expect(isNoticeList([])).toBe(false);
        expect(isNoticeList([' 앞에 공백'])).toBe(false);
    });
});

describe('validateGoodDealNoticeOutput', () => {
    it('keeps a no-stacking rule, the per-use amount and exclusions quoted from the notice', () => {
        expect(validateGoodDealNoticeOutput(output({
            stacking: { status: 'NOT_ALLOWED', quote: happyconNotices[1] },
            maxPayment: { amount: 500_000, quote: '최대 결제 금액은 50만원입니다.' },
            excludedStores: [
                { name: '공항', quote: happyconNotices[3] },
                { name: '휴게소', quote: happyconNotices[3] },
            ],
        }), happyconNotices, provider)).toEqual({
            noticeHash: goodDealNoticeHash(happyconNotices),
            provider: 'openai',
            model: 'test-model',
            noStacking: { quote: happyconNotices[1] },
            maxPayment: { amount: 500_000, quote: '최대 결제 금액은 50만원입니다.' },
            excludedItems: [],
            excludedStores: ['공항', '휴게소'],
        });
    });

    it('drops what the notice does not say', () => {
        const analysis = validateGoodDealNoticeOutput(output({
            // Partial stacking never narrows anything.
            stacking: { status: 'PARTIAL', quote: sevenElevenNotices[3] },
            // 30만원 is not written in the quote.
            maxPayment: { amount: 300_000, quote: sevenElevenNotices[0] },
            excludedItems: [
                { name: '담배', quote: sevenElevenNotices[2] },
                { name: '주류', quote: sevenElevenNotices[2] },
                { name: '복권', quote: '복권은 살 수 없습니다.' },
            ],
        }), sevenElevenNotices, provider);
        expect(analysis.noStacking).toBeUndefined();
        expect(analysis.maxPayment).toBeUndefined();
        expect(analysis.excludedItems).toEqual(['담배']);

        expect(validateGoodDealNoticeOutput(output({
            stacking: { status: 'NOT_ALLOWED', quote: '다른 할인과 중복 불가' },
        }), sevenElevenNotices, provider).noStacking).toBeUndefined();
        expect(() => validateGoodDealNoticeOutput({ stacking: 'NOT_ALLOWED' }, sevenElevenNotices, provider))
            .toThrow();
    });
});

describe('withGoodDealNoticeAnalysis', () => {
    type Item = { brand: string; notices?: string[]; noticeAnalysis?: GoodDealNoticeAnalysis };
    const observation: { items: Item[] } = {
        items: [
            { brand: '파리바게뜨', notices: happyconNotices },
            { brand: '노랑통닭' },
        ],
    };

    it('asks the model once per notice text and reuses the stored reading after that', async () => {
        const extract = vi.fn().mockResolvedValue(output({
            stacking: { status: 'NOT_ALLOWED', quote: happyconNotices[1] },
        }));
        const first = await withGoodDealNoticeAnalysis(observation, {
            history: [],
            provider: { ...provider, extract },
            maxCalls: 10,
        });
        expect(first).toMatchObject({ analyzed: 1, cached: 0, diagnostics: [] });
        expect(first.observation.items[0].noticeAnalysis?.noStacking).toBeDefined();
        expect(first.observation.items[1]).toEqual({ brand: '노랑통닭' });

        const second = await withGoodDealNoticeAnalysis(observation, {
            history: [JSON.stringify({ items: first.observation.items })],
            provider: { ...provider, extract },
            maxCalls: 10,
        });
        expect(second).toMatchObject({ analyzed: 0, cached: 1 });
        expect(second.observation.items[0].noticeAnalysis).toEqual(first.observation.items[0].noticeAnalysis);
        expect(extract).toHaveBeenCalledTimes(1);
    });

    it('makes one call for brands sharing a notice text', async () => {
        const extract = vi.fn().mockResolvedValue(output());
        const shared: { items: Item[] } = {
            items: [
                { brand: '파리바게뜨', notices: happyconNotices },
                { brand: '쉐이크쉑', notices: happyconNotices },
            ],
        };
        const run = await withGoodDealNoticeAnalysis(shared, { history: [], provider: { ...provider, extract }, maxCalls: 10 });
        expect(extract).toHaveBeenCalledTimes(1);
        expect(run.analyzed).toBe(1);
        expect(run.observation.items.map(item => item.noticeAnalysis?.noticeHash))
            .toEqual([goodDealNoticeHash(happyconNotices), goodDealNoticeHash(happyconNotices)]);
    });

    it('leaves the brand without notice conditions when the model is missing, capped or fails', async () => {
        expect(await withGoodDealNoticeAnalysis(observation, { history: [], maxCalls: 10 }))
            .toMatchObject({ analyzed: 0, diagnostics: [expect.stringContaining('OPENAI_API_KEY')] });
        expect(await withGoodDealNoticeAnalysis(observation, {
            history: [],
            provider: { ...provider, extract: vi.fn() },
            maxCalls: 0,
        })).toMatchObject({ diagnostics: [expect.stringContaining('상한 0건')] });
        const failed = await withGoodDealNoticeAnalysis(observation, {
            history: [],
            provider: { ...provider, extract: vi.fn().mockRejectedValue(new Error('timeout')) },
            maxCalls: 10,
        });
        expect(failed.diagnostics).toEqual(['파리바게뜨 유의사항 해석 실패: timeout']);
        expect(failed.observation.items[0].noticeAnalysis).toBeUndefined();
    });
});

describe('goodDealPromotions with a brand notice', () => {
    const base: GoodDealObservation = {
        observedAt: new Date('2026-12-02T02:00:00.000Z'),
        kakaopayVersion: '26.11.0',
        parserVersion: 3,
        items: [],
        structure: [],
    };

    it('keeps other partner discounts out when the notice says they do not stack', () => {
        const [paris] = goodDealPromotions({
            ...base,
            items: [{
                brand: '파리바게뜨',
                rate: 20,
                terms: { maxDiscount: 5_000, dailyCount: 1, endsOn: '2026-12-07' },
                notices: happyconNotices,
                noticeAnalysis: {
                    noticeHash: goodDealNoticeHash(happyconNotices),
                    provider: 'openai',
                    noStacking: { quote: happyconNotices[1] },
                    maxPayment: { amount: 300_000, quote: '최대 결제 금액은 30만원입니다.' },
                    excludedItems: [],
                    excludedStores: ['공항', '휴게소'],
                },
            }],
        });
        expect(paris.fieldEvidence).toEqual({ 'compatibility.exclusiveWithOtherProviders': [happyconNotices[1]] });
        expect(paris.offer).toMatchObject({
            action: { maxBenefit: 5_000 },
            compatibility: { exclusiveWithOtherProviders: true },
            limitConfig: { dailyCount: 1 },
        });
        expect(paris.offer.condition.requiredNote).toBe(
            '굿딜 상세 화면 기준 매일 1회 · 최대 5,000원 · 2026-12-07까지 할인이에요. ' +
            '통신사·카드 등 다른 제휴 할인과 같이 쓸 수 없어요. 일부 매장 제외: 공항, 휴게소. ' +
            '상품권 조건은 바뀔 수 있으니 굿딜 화면에서 확인하세요.',
        );
    });

    it('lowers the per-use cap to the notice amount but never raises it', () => {
        const capped = (amount: number) => goodDealPromotions({
            ...base,
            items: [{
                brand: '쉐이크쉑',
                rate: 20,
                terms: { endsOn: '2026-12-13' },
                noticeAnalysis: {
                    noticeHash: 'x',
                    provider: 'openai',
                    maxPayment: { amount, quote: '' },
                    excludedItems: [],
                    excludedStores: [],
                },
            }],
        })[0].offer;
        expect(capped(300_000).action.maxBenefit).toBe(60_000);
        expect(capped(1_000_000).action.maxBenefit).toBe(100_000);
        expect(capped(300_000).compatibility.exclusiveWithOtherProviders).toBeUndefined();
    });
});
