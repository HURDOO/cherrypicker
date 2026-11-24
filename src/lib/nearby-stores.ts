// Nearby convenience stores for the map view. The server asks Kakao Local
// (category CS2) so the REST key never reaches the browser.

export const CONVENIENCE_BRAND_IDS = ['cu', 'gs25', 'seveneleven', 'emart24'] as const;
export type ConvenienceBrandId = typeof CONVENIENCE_BRAND_IDS[number];

export const NEARBY_STORE_RADIUS_METERS = 500;
const KAKAO_PAGE_SIZE = 15;
const KAKAO_MAX_PAGES = 3;
const KAKAO_CATEGORY_URL = 'https://dapi.kakao.com/v2/local/search/category.json';

export interface NearbyStore {
    id: string;
    name: string;
    brandId: ConvenienceBrandId | null;
    latitude: number;
    longitude: number;
    distanceMeters: number;
    address: string;
}

export interface NearbyStoresResult {
    source: 'kakao' | 'sample';
    stores: NearbyStore[];
}

export interface StoreLocation {
    latitude: number;
    longitude: number;
}

// Order matters: '이마트24' must win over a generic '이마트' match elsewhere.
const BRAND_PATTERNS: Array<[ConvenienceBrandId, RegExp]> = [
    ['emart24', /이마트\s*24|emart\s*24/i],
    ['gs25', /gs\s*25/i],
    ['seveneleven', /세븐\s*일레븐|7\s*-?\s*eleven/i],
    ['cu', /(^|[\s>])cu($|[\s>])|씨유/i],
];

export const matchConvenienceBrandId = (
    placeName: string,
    categoryName = '',
): ConvenienceBrandId | null => {
    // Kakao puts the chain in the last category segment ("가정,생활 > 편의점 > CU").
    const lastCategory = categoryName.split('>').pop()?.trim() ?? '';
    for (const text of [lastCategory, placeName]) {
        for (const [brandId, pattern] of BRAND_PATTERNS) {
            if (pattern.test(text)) return brandId;
        }
    }
    return null;
};

const parseCoordinates = (
    latitudeText: string | null,
    longitudeText: string | null,
): StoreLocation | null => {
    if (!latitudeText?.trim() || !longitudeText?.trim()) return null;
    const latitude = Number(latitudeText);
    const longitude = Number(longitudeText);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return { latitude, longitude };
};

// Rough bounding box of South Korea; Kakao Local only covers Korea.
export const parseStoreLocation = (
    latitudeText: string | null,
    longitudeText: string | null,
): StoreLocation | null => {
    const location = parseCoordinates(latitudeText, longitudeText);
    if (!location) return null;
    const { latitude, longitude } = location;
    if (latitude < 33 || latitude > 39 || longitude < 124 || longitude > 132) return null;
    return location;
};

interface KakaoPlace {
    id?: unknown;
    place_name?: unknown;
    category_name?: unknown;
    road_address_name?: unknown;
    address_name?: unknown;
    x?: unknown;
    y?: unknown;
    distance?: unknown;
}

const asText = (value: unknown) => typeof value === 'string' ? value : '';

export const parseKakaoPlaces = (documents: unknown): NearbyStore[] => {
    if (!Array.isArray(documents)) return [];
    return documents.flatMap((place: KakaoPlace) => {
        const id = asText(place.id);
        const name = asText(place.place_name);
        const location = parseCoordinates(asText(place.y), asText(place.x));
        if (!id || !name || !location) return [];
        const { latitude, longitude } = location;
        return [{
            id,
            name,
            brandId: matchConvenienceBrandId(name, asText(place.category_name)),
            latitude,
            longitude,
            distanceMeters: Number(asText(place.distance)) || 0,
            address: asText(place.road_address_name) || asText(place.address_name),
        }];
    });
};

export class NearbyStoresError extends Error {}

export const fetchKakaoConvenienceStores = async (
    location: StoreLocation,
    apiKey: string,
    fetchImpl: typeof fetch = fetch,
): Promise<NearbyStore[]> => {
    const fetchPage = async (page: number) => {
        const params = new URLSearchParams({
            category_group_code: 'CS2',
            x: String(location.longitude),
            y: String(location.latitude),
            radius: String(NEARBY_STORE_RADIUS_METERS),
            sort: 'distance',
            size: String(KAKAO_PAGE_SIZE),
            page: String(page),
        });
        const response = await fetchImpl(`${KAKAO_CATEGORY_URL}?${params}`, {
            headers: { Authorization: `KakaoAK ${apiKey}` },
            cache: 'no-store',
            signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) {
            throw new NearbyStoresError(`Kakao Local responded ${response.status}`);
        }
        return await response.json() as {
            documents?: unknown;
            meta?: { is_end?: unknown; pageable_count?: unknown };
        };
    };

    // The first page says how many pages exist; fetch the rest together.
    const first = await fetchPage(1);
    const pageable = Number(first.meta?.pageable_count);
    const pageCount = first.meta?.is_end === false
        ? Math.min(KAKAO_MAX_PAGES, Math.max(2, Math.ceil((Number.isFinite(pageable) ? pageable : 0) / KAKAO_PAGE_SIZE)))
        : 1;
    const rest = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, index) => fetchPage(index + 2)),
    );
    const seen = new Set<string>();
    return [first, ...rest]
        .flatMap(body => parseKakaoPlaces(body.documents))
        .filter(store => !seen.has(store.id) && Boolean(seen.add(store.id)));
};

// Fixed offsets around the caller, only for local development without a key.
const SAMPLE_OFFSETS: Array<[string, ConvenienceBrandId | null, number, number]> = [
    ['CU 예시점', 'cu', 0.0009, 0.0006],
    ['GS25 예시점', 'gs25', -0.0011, 0.0014],
    ['세븐일레븐 예시점', 'seveneleven', 0.0016, -0.0012],
    ['이마트24 예시점', 'emart24', -0.0006, -0.0019],
    ['CU 예시2호점', 'cu', -0.0024, 0.0003],
    ['GS25 예시2호점', 'gs25', 0.0021, 0.0024],
    ['동네 편의점 예시', null, 0.0003, -0.0031],
];

export const distanceMetersBetween = (from: StoreLocation, to: StoreLocation) => {
    const radians = (degrees: number) => degrees * Math.PI / 180;
    const dLat = radians(to.latitude - from.latitude);
    const dLng = radians(to.longitude - from.longitude);
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(dLng / 2) ** 2;
    return Math.round(6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
};

export const getSampleConvenienceStores = (location: StoreLocation): NearbyStore[] =>
    SAMPLE_OFFSETS.map(([name, brandId, dLat, dLng], index) => {
        const store = {
            latitude: location.latitude + dLat,
            longitude: location.longitude + dLng,
        };
        return {
            id: `sample-${index}`,
            name,
            brandId,
            ...store,
            distanceMeters: distanceMetersBetween(location, store),
            address: '개발용 예시 위치',
        };
    }).sort((a, b) => a.distanceMeters - b.distanceMeters);
