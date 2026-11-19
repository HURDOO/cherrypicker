import type { NextRequest } from 'next/server';
import {
    fetchKakaoConvenienceStores,
    getSampleConvenienceStores,
    parseStoreLocation,
    type NearbyStoresResult,
} from '@/lib/nearby-stores';

export const dynamic = 'force-dynamic';

const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { expiresAt: number; result: NearbyStoresResult }>();

const noStore = { 'Cache-Control': 'no-store' };

// ~11 m grid: enough for walking distance, and nearby callers share one Kakao call.
const roundCoordinate = (value: number) => Math.round(value * 10_000) / 10_000;

export async function GET(request: NextRequest) {
    const params = request.nextUrl.searchParams;
    const parsed = parseStoreLocation(params.get('lat'), params.get('lng'));
    if (!parsed) {
        return Response.json(
            { error: '국내 위치 좌표가 필요합니다.' },
            { status: 400, headers: noStore },
        );
    }
    const location = {
        latitude: roundCoordinate(parsed.latitude),
        longitude: roundCoordinate(parsed.longitude),
    };

    const apiKey = process.env.KAKAO_REST_API_KEY;
    if (!apiKey) {
        const allowSample = process.env.NODE_ENV !== 'production' ||
            process.env.NEARBY_STORES_SAMPLE === 'true';
        if (!allowSample) {
            return Response.json(
                { error: '주변 매장 검색이 아직 설정되지 않았습니다.' },
                { status: 503, headers: noStore },
            );
        }
        const result: NearbyStoresResult = {
            source: 'sample',
            stores: getSampleConvenienceStores(location),
        };
        return Response.json(result, { headers: noStore });
    }

    const key = `${location.latitude},${location.longitude}`;
    const cached = cache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
        return Response.json(cached.result, { headers: noStore });
    }

    try {
        const result: NearbyStoresResult = {
            source: 'kakao',
            stores: await fetchKakaoConvenienceStores(location, apiKey),
        };
        if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
        cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, result });
        return Response.json(result, { headers: noStore });
    } catch {
        // Never log the caller's coordinates.
        console.error('nearby-stores: Kakao Local request failed');
        return Response.json(
            { error: '주변 매장을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' },
            { status: 502, headers: noStore },
        );
    }
}
