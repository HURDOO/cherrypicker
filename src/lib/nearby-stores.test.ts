import { describe, expect, it, vi } from 'vitest';
import {
    distanceMetersBetween,
    fetchKakaoConvenienceStores,
    getSampleConvenienceStores,
    matchConvenienceBrandId,
    parseKakaoPlaces,
    parseStoreLocation,
} from './nearby-stores';

describe('matchConvenienceBrandId', () => {
    it('reads the chain from the last Kakao category segment', () => {
        expect(matchConvenienceBrandId('씨유 역삼점', '가정,생활 > 편의점 > CU')).toBe('cu');
        expect(matchConvenienceBrandId('지에스 강남점', '가정,생활 > 편의점 > GS25')).toBe('gs25');
        expect(matchConvenienceBrandId('역삼점', '가정,생활 > 편의점 > 세븐일레븐')).toBe('seveneleven');
        expect(matchConvenienceBrandId('강남점', '가정,생활 > 편의점 > 이마트24')).toBe('emart24');
    });

    it('falls back to the place name', () => {
        expect(matchConvenienceBrandId('CU 역삼점')).toBe('cu');
        expect(matchConvenienceBrandId('GS25 역삼점')).toBe('gs25');
        expect(matchConvenienceBrandId('7-Eleven 강남점')).toBe('seveneleven');
        expect(matchConvenienceBrandId('이마트24 R강남점')).toBe('emart24');
    });

    it('does not treat words containing cu as CU', () => {
        expect(matchConvenienceBrandId('Cucumber Mart', '가정,생활 > 편의점')).toBeNull();
        expect(matchConvenienceBrandId('행복 편의점', '가정,생활 > 편의점')).toBeNull();
    });
});

describe('parseStoreLocation', () => {
    it('accepts coordinates inside Korea only', () => {
        expect(parseStoreLocation('37.4979', '127.0276')).toEqual({ latitude: 37.4979, longitude: 127.0276 });
        expect(parseStoreLocation('40.7', '-74')).toBeNull();
        expect(parseStoreLocation('abc', '127')).toBeNull();
        expect(parseStoreLocation(null, '127')).toBeNull();
    });
});

describe('parseKakaoPlaces', () => {
    it('maps documents and skips malformed ones', () => {
        expect(parseKakaoPlaces([
            {
                id: '1',
                place_name: 'CU 역삼점',
                category_name: '가정,생활 > 편의점 > CU',
                road_address_name: '서울 강남구 테헤란로 1',
                address_name: '서울 강남구 역삼동 1',
                x: '127.03',
                y: '37.50',
                distance: '120',
            },
            { id: '2', place_name: '좌표 없음' },
        ])).toEqual([{
            id: '1',
            name: 'CU 역삼점',
            brandId: 'cu',
            latitude: 37.5,
            longitude: 127.03,
            distanceMeters: 120,
            address: '서울 강남구 테헤란로 1',
        }]);
        expect(parseKakaoPlaces(undefined)).toEqual([]);
    });
});

describe('fetchKakaoConvenienceStores', () => {
    const place = (id: string) => ({ id, place_name: `GS25 ${id}`, x: '127', y: '37.5', distance: '10' });

    it('fetches the remaining pages after the first and sends the key as a header', async () => {
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(Response.json({
                documents: [place('a')],
                meta: { is_end: false, pageable_count: 20 },
            }))
            .mockResolvedValueOnce(Response.json({ documents: [place('b'), place('a')], meta: { is_end: true } }));
        const stores = await fetchKakaoConvenienceStores(
            { latitude: 37.5, longitude: 127 },
            'test-key',
            fetchImpl as unknown as typeof fetch,
        );
        expect(stores.map(store => store.id)).toEqual(['a', 'b']);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        const [url, init] = fetchImpl.mock.calls[0];
        expect(url).toContain('category_group_code=CS2');
        expect(url).toContain('x=127');
        expect(url).toContain('y=37.5');
        expect(url).not.toContain('test-key');
        expect(fetchImpl.mock.calls[1][0]).toContain('page=2');
        expect(init.headers).toEqual({ Authorization: 'KakaoAK test-key' });
    });

    it('stops at three pages', async () => {
        const fetchImpl = vi.fn().mockImplementation(async () => Response.json({
            documents: [],
            meta: { is_end: false, pageable_count: 45 },
        }));
        await fetchKakaoConvenienceStores(
            { latitude: 37.5, longitude: 127 },
            'test-key',
            fetchImpl as unknown as typeof fetch,
        );
        expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('throws when Kakao rejects the request', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 401 }));
        await expect(fetchKakaoConvenienceStores(
            { latitude: 37.5, longitude: 127 },
            'bad',
            fetchImpl as unknown as typeof fetch,
        )).rejects.toThrow('401');
    });
});

describe('sample stores', () => {
    it('surround the caller sorted by distance', () => {
        const origin = { latitude: 37.5, longitude: 127 };
        const stores = getSampleConvenienceStores(origin);
        expect(stores.length).toBeGreaterThan(3);
        const distances = stores.map(store => store.distanceMeters);
        expect(distances).toEqual([...distances].sort((a, b) => a - b));
        expect(Math.max(...distances)).toBeLessThan(500);
    });

    it('measures distance in metres', () => {
        // 0.001° latitude ≈ 111 m.
        expect(distanceMetersBetween({ latitude: 37.5, longitude: 127 }, { latitude: 37.501, longitude: 127 }))
            .toBe(111);
    });
});
