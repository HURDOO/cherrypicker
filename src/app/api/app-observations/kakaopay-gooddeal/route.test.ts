import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    ingestGoodDealObservation: vi.fn(),
    recentGoodDealDocumentContents: vi.fn(),
    extract: vi.fn(),
}));

vi.mock('@/lib/promotion-collector', () => ({
    ingestGoodDealObservation: mocks.ingestGoodDealObservation,
    recentGoodDealDocumentContents: mocks.recentGoodDealDocumentContents,
}));

vi.mock('@/lib/gooddeal-notices', async importOriginal => ({
    ...await importOriginal<typeof import('@/lib/gooddeal-notices')>(),
    createGoodDealNoticeProvider: () => ({ id: 'openai', model: 'test-model', extract: mocks.extract }),
}));

vi.mock('@/lib/api-server', async () => {
    const { HttpError } = await import('@/lib/http-error');
    return {
        HttpError,
        readJsonObject: async (request: Request) => request.json(),
        handleRouteError: (error: unknown) => error instanceof HttpError
            ? Response.json({ error: error.message }, { status: error.status })
            : Response.json({ error: 'server error' }, { status: 500 }),
    };
});

import { POST } from './route';

const TOKEN = 't'.repeat(40);

const upload = {
    observedAt: '2026-10-20T08:30:00+09:00',
    kakaopayVersion: '26.8.10',
    parserVersion: 2,
    status: 'ok',
    items: [{ brand: '투썸플레이스', rate: 20 }],
};

const request = (token: string | undefined, body: unknown = upload) => new Request(
    'http://localhost/api/app-observations/kakaopay-gooddeal',
    {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token && { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(body),
    },
);

describe('GoodDeal observation upload route', () => {
    beforeEach(() => {
        vi.stubEnv('KAKAOPAY_GOODDEAL_UPLOAD_TOKEN', TOKEN);
        mocks.ingestGoodDealObservation.mockReset();
        mocks.ingestGoodDealObservation.mockReturnValue({ status: 'applied', reasons: [] });
        mocks.recentGoodDealDocumentContents.mockReturnValue([]);
        mocks.extract.mockReset();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('applies an upload carrying the device token', async () => {
        const response = await POST(request(TOKEN));

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        await expect(response.json()).resolves.toEqual({
            status: 'applied',
            reasons: [],
            notices: { analyzed: 0, cached: 0, diagnostics: [] },
        });
        expect(mocks.ingestGoodDealObservation).toHaveBeenCalledWith(expect.objectContaining({
            parserVersion: 2,
            items: [{ brand: '투썸플레이스', rate: 20 }],
        }));
    });

    it('reads the brand notices before applying a v3 upload', async () => {
        const notices = ['제휴 할인(카드, 통신사, 기타 제휴 행사 등)/ 매장 할인 행사/ 기타 온라인 쿠폰 사용 등은 중복 적용 불가합니다.'];
        mocks.extract.mockResolvedValue({
            stacking: { status: 'NOT_ALLOWED', quote: notices[0] },
            maxPayment: { amount: null, quote: '' },
            excludedItems: [],
            excludedStores: [],
        });

        const response = await POST(request(TOKEN, {
            ...upload,
            parserVersion: 3,
            items: [{ brand: '파리바게뜨', rate: 20, terms: { maxDiscount: 5_000 }, notices }],
        }));

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({ notices: { analyzed: 1, cached: 0 } });
        expect(mocks.extract).toHaveBeenCalledWith({ brand: '파리바게뜨', notices });
        expect(mocks.ingestGoodDealObservation).toHaveBeenCalledWith(expect.objectContaining({
            items: [expect.objectContaining({
                brand: '파리바게뜨',
                noticeAnalysis: expect.objectContaining({ noStacking: { quote: notices[0] } }),
            })],
        }));
    });

    it('rejects notice text that carries personal data or a long number', async () => {
        const send = (notices: string[]) => POST(request(TOKEN, {
            ...upload,
            parserVersion: 3,
            items: [{ brand: '파리바게뜨', rate: 20, notices }],
        }));

        expect((await send(['충전계좌 은행 1234, 변경하기'])).status).toBe(400);
        expect((await send(['결제 코드 1234 5678 9012'])).status).toBe(400);
        expect((await send(['02:58'])).status).toBe(400);
        expect(mocks.ingestGoodDealObservation).not.toHaveBeenCalled();
        expect(mocks.extract).not.toHaveBeenCalled();
    });

    it('rejects a missing or wrong token without reading the observation', async () => {
        expect((await POST(request(undefined))).status).toBe(401);
        expect((await POST(request('x'.repeat(40)))).status).toBe(401);
        expect(mocks.ingestGoodDealObservation).not.toHaveBeenCalled();
    });

    it('stays closed until the server has a long enough token', async () => {
        vi.stubEnv('KAKAOPAY_GOODDEAL_UPLOAD_TOKEN', 'short');

        expect((await POST(request('short'))).status).toBe(503);
        expect(mocks.ingestGoodDealObservation).not.toHaveBeenCalled();
    });

    it('answers 422 with the reasons when the gate holds the upload', async () => {
        mocks.ingestGoodDealObservation.mockReturnValue({
            status: 'held',
            reasons: ['직전 반영 브랜드 중 80%만 남았습니다.'],
        });

        const response = await POST(request(TOKEN));

        expect(response.status).toBe(422);
        await expect(response.json()).resolves.toMatchObject({
            reasons: ['직전 반영 브랜드 중 80%만 남았습니다.'],
        });
    });

    it('rejects an upload that is not a successful observation', async () => {
        const response = await POST(request(TOKEN, { ...upload, status: 'failed' }));

        expect(response.status).toBe(400);
        expect(mocks.ingestGoodDealObservation).not.toHaveBeenCalled();
    });
});
