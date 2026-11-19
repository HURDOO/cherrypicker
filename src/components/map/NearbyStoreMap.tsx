'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, LocateFixed, MapPin, Minus, Plus, RefreshCw } from 'lucide-react';

import { BrandLogo } from '@/components/design-lab/BrandLogo';
import {
    CONVENIENCE_BRAND_IDS,
    type ConvenienceBrandId,
    type NearbyStore,
    type NearbyStoresResult,
    type StoreLocation,
} from '@/lib/nearby-stores';
import { getPaymentTargetHref } from '@/utils/paymentTarget';
import { formatDistance, getVisibleTiles, toWorldPoint, type WorldPoint } from '@/utils/mapProjection';

const BRAND_NAMES: Record<ConvenienceBrandId, string> = {
    cu: 'CU',
    gs25: 'GS25',
    seveneleven: '세븐일레븐',
    emart24: '이마트24',
};

const MAP_HEIGHT = 340;
// Wide enough for the max-w-md column; tiles outside are clipped.
const MAP_HALF_WIDTH = 260;
const DEFAULT_ZOOM = 16;
const MIN_ZOOM = 14;
const MAX_ZOOM = 18;
const DRAG_THRESHOLD = 6;

type LoadState =
    | { status: 'locating' }
    | { status: 'loading'; location: StoreLocation }
    | { status: 'ready'; location: StoreLocation; result: NearbyStoresResult }
    | { status: 'error'; message: string; location?: StoreLocation };

const getCurrentPosition = () => new Promise<GeolocationPosition>((resolve, reject) => {
    if (!('geolocation' in navigator)) {
        reject(new Error('unsupported'));
        return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 60_000,
    });
});

const describeLocationError = (error: unknown) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) {
        return '주변 편의점을 보려면 브라우저에서 위치 권한을 허용해 주세요.';
    }
    if (error instanceof Error && error.message === 'unsupported') {
        return '이 기기에서는 위치 기능을 사용할 수 없습니다.';
    }
    return '현재 위치를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.';
};

export function NearbyStoreMap() {
    const router = useRouter();
    const [state, setState] = useState<LoadState>({ status: 'locating' });
    const [zoom, setZoom] = useState(DEFAULT_ZOOM);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [brandFilter, setBrandFilter] = useState<ConvenienceBrandId | null>(null);
    const drag = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | undefined>(undefined);

    const load = useCallback(async () => {
        setState({ status: 'locating' });
        let location: StoreLocation;
        try {
            const position = await getCurrentPosition();
            location = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        } catch (error) {
            setState({ status: 'error', message: describeLocationError(error) });
            return;
        }
        setPan({ x: 0, y: 0 });
        setState({ status: 'loading', location });
        try {
            const params = new URLSearchParams({
                lat: String(location.latitude),
                lng: String(location.longitude),
            });
            const response = await fetch(`/api/nearby-stores?${params}`, { cache: 'no-store' });
            const body = await response.json() as NearbyStoresResult & { error?: string };
            if (!response.ok) throw new Error(body.error || '주변 매장을 불러오지 못했습니다.');
            setState({ status: 'ready', location, result: body });
        } catch (error) {
            setState({
                status: 'error',
                location,
                message: error instanceof Error ? error.message : '주변 매장을 불러오지 못했습니다.',
            });
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const location = state.status === 'locating' ? undefined : state.location;
    const stores = useMemo(
        () => state.status === 'ready' ? state.result.stores : [],
        [state],
    );
    const brandCounts = useMemo(() => {
        const counts = new Map<ConvenienceBrandId, number>();
        for (const store of stores) {
            if (store.brandId) counts.set(store.brandId, (counts.get(store.brandId) ?? 0) + 1);
        }
        return CONVENIENCE_BRAND_IDS
            .filter(brandId => counts.has(brandId))
            .map(brandId => ({ brandId, count: counts.get(brandId) ?? 0 }));
    }, [stores]);
    const visibleStores = brandFilter ? stores.filter(store => store.brandId === brandFilter) : stores;

    const userPoint = location ? toWorldPoint(location.latitude, location.longitude, zoom) : undefined;
    const center: WorldPoint | undefined = userPoint && { x: userPoint.x - pan.x, y: userPoint.y - pan.y };
    const tiles = center ? getVisibleTiles(center, zoom, MAP_HALF_WIDTH, MAP_HEIGHT / 2) : [];

    const openBrand = (brandId: ConvenienceBrandId) => {
        router.push(getPaymentTargetHref('/', { kind: 'BRAND', brandId, label: BRAND_NAMES[brandId] }));
    };

    const changeZoom = (delta: number) => {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + delta));
        if (next === zoom) return;
        const factor = 2 ** (next - zoom);
        setPan(current => ({ x: current.x * factor, y: current.y * factor }));
        setZoom(next);
    };

    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        drag.current = { startX: event.clientX, startY: event.clientY, panX: pan.x, panY: pan.y, moved: false };
    };
    const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (!current) return;
        const dx = event.clientX - current.startX;
        const dy = event.clientY - current.startY;
        if (!current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        if (!current.moved) {
            current.moved = true;
            event.currentTarget.setPointerCapture(event.pointerId);
        }
        setPan({ x: current.panX + dx, y: current.panY + dy });
    };
    const onPointerUp = () => {
        // Keep the flag until the click event that follows pointerup has been handled.
        window.setTimeout(() => { drag.current = undefined; });
    };
    const selectMarker = (store: NearbyStore) => {
        if (drag.current?.moved || !store.brandId) return;
        openBrand(store.brandId);
    };

    return (
        <main className="mx-auto min-h-screen max-w-md bg-white pb-32">
            <header className="flex items-center gap-2 px-3 pb-3 pt-4">
                <Link
                    href="/"
                    aria-label="홈으로"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                >
                    <ChevronLeft className="h-5 w-5" />
                </Link>
                <h1 className="flex-1 text-[19px] font-black tracking-[-0.03em] text-slate-950">
                    내 주변 편의점
                </h1>
                <button
                    type="button"
                    onClick={() => void load()}
                    aria-label="다시 찾기"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
                >
                    <RefreshCw className={clsx('h-[18px] w-[18px]', (state.status === 'locating' || state.status === 'loading') && 'animate-spin')} />
                </button>
            </header>

            <div
                className="relative touch-none select-none overflow-hidden bg-slate-100"
                style={{ height: MAP_HEIGHT }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
            >
                {center && tiles.map(tile => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        key={tile.key}
                        src={`https://tile.openstreetmap.org/${tile.zoom}/${tile.x}/${tile.y}.png`}
                        alt=""
                        draggable={false}
                        className="pointer-events-none absolute h-64 w-64 max-w-none"
                        style={{
                            left: `calc(50% + ${tile.left}px)`,
                            top: `calc(50% + ${tile.top}px)`,
                        }}
                    />
                ))}

                {center && visibleStores.map(store => {
                    const point = toWorldPoint(store.latitude, store.longitude, zoom);
                    return (
                        <button
                            key={store.id}
                            type="button"
                            onClick={() => selectMarker(store)}
                            disabled={!store.brandId}
                            aria-label={`${store.name} ${formatDistance(store.distanceMeters)}${store.brandId ? ', 혜택 보기' : ''}`}
                            className="absolute -translate-x-1/2 -translate-y-full"
                            style={{
                                left: `calc(50% + ${point.x - center.x}px)`,
                                top: `calc(50% + ${point.y - center.y}px)`,
                            }}
                        >
                            <span className="flex flex-col items-center">
                                {store.brandId ? (
                                    <BrandLogo
                                        brand={{ id: store.brandId, name: BRAND_NAMES[store.brandId] }}
                                        className="h-9 w-9 rounded-full border-2 border-white text-[11px] shadow-md"
                                        imageClassName="p-1"
                                    />
                                ) : (
                                    <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-400 shadow">
                                        <MapPin className="h-3.5 w-3.5 text-white" />
                                    </span>
                                )}
                                <span className="h-2 w-0.5 bg-slate-700" />
                            </span>
                        </button>
                    );
                })}

                {center && userPoint && (
                    <span
                        aria-label="내 위치"
                        className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-blue-600 shadow-[0_0_0_6px_rgba(37,99,235,0.2)]"
                        style={{
                            left: `calc(50% + ${userPoint.x - center.x}px)`,
                            top: `calc(50% + ${userPoint.y - center.y}px)`,
                        }}
                    />
                )}

                {!center && (
                    <div className="absolute inset-0 flex items-center justify-center text-[13px] font-bold text-slate-500">
                        {state.status === 'error' ? '위치를 확인하지 못했어요' : '현재 위치를 확인하고 있어요'}
                    </div>
                )}

                {center && (
                    <div className="absolute right-3 top-3 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow">
                        <button type="button" aria-label="확대" onClick={() => changeZoom(1)} className="flex h-9 w-9 items-center justify-center text-slate-700">
                            <Plus className="h-4 w-4" />
                        </button>
                        <button type="button" aria-label="축소" onClick={() => changeZoom(-1)} className="flex h-9 w-9 items-center justify-center border-t border-slate-200 text-slate-700">
                            <Minus className="h-4 w-4" />
                        </button>
                    </div>
                )}
                {center && (pan.x !== 0 || pan.y !== 0) && (
                    <button
                        type="button"
                        aria-label="내 위치로"
                        onClick={() => setPan({ x: 0, y: 0 })}
                        className="absolute bottom-7 right-3 flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-blue-600 shadow"
                    >
                        <LocateFixed className="h-4 w-4" />
                    </button>
                )}
                <a
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noreferrer"
                    className="absolute bottom-0 right-0 bg-white/80 px-1.5 py-0.5 text-[10px] text-slate-600"
                >
                    © OpenStreetMap
                </a>
            </div>

            <div className="px-5">
                {state.status === 'ready' && state.result.source === 'sample' && (
                    <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-800">
                        개발용 예시 매장입니다. 실제 매장은 카카오 API 키를 설정하면 보입니다.
                    </p>
                )}
                {state.status === 'error' && (
                    <div className="mt-4 rounded-2xl bg-slate-50 p-4 text-center">
                        <p className="text-[13px] font-bold text-slate-700">{state.message}</p>
                        <button
                            type="button"
                            onClick={() => void load()}
                            className="mt-3 h-10 rounded-full bg-slate-900 px-5 text-[13px] font-black text-white"
                        >
                            다시 시도
                        </button>
                    </div>
                )}

                {brandCounts.length > 0 && (
                    <div className="-mx-5 mt-4 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        <div role="tablist" aria-label="편의점 브랜드" className="flex w-max gap-2">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={brandFilter === null}
                                onClick={() => setBrandFilter(null)}
                                className={clsx(
                                    'h-10 rounded-full border px-4 text-[13px] font-black',
                                    brandFilter === null
                                        ? 'border-slate-950 bg-slate-950 text-white'
                                        : 'border-slate-200 bg-white text-slate-500',
                                )}
                            >
                                전체 {stores.length}
                            </button>
                            {brandCounts.map(({ brandId, count }) => (
                                <button
                                    key={brandId}
                                    type="button"
                                    role="tab"
                                    aria-selected={brandFilter === brandId}
                                    onClick={() => setBrandFilter(current => current === brandId ? null : brandId)}
                                    className={clsx(
                                        'h-10 rounded-full border px-4 text-[13px] font-black',
                                        brandFilter === brandId
                                            ? 'border-blue-600 bg-blue-600 text-white'
                                            : 'border-slate-200 bg-white text-slate-500',
                                    )}
                                >
                                    {BRAND_NAMES[brandId]} {count}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {state.status === 'ready' && stores.length === 0 && (
                    <p className="mt-6 text-center text-[13px] font-bold text-slate-500">
                        500m 안에 편의점이 없어요.
                    </p>
                )}

                <ul className="mt-3 divide-y divide-slate-100">
                    {visibleStores.map(store => (
                        <li key={store.id}>
                            {store.brandId ? (
                                <button
                                    type="button"
                                    onClick={() => openBrand(store.brandId!)}
                                    className="flex w-full items-center gap-3 py-3 text-left"
                                >
                                    <BrandLogo
                                        brand={{ id: store.brandId, name: BRAND_NAMES[store.brandId] }}
                                        className="h-11 w-11 shrink-0 rounded-2xl border border-slate-100"
                                        imageClassName="p-1.5"
                                    />
                                    <StoreText store={store} />
                                    <span className="flex shrink-0 items-center gap-0.5 text-[12px] font-black text-blue-600">
                                        혜택 보기
                                        <ChevronRight className="h-4 w-4" />
                                    </span>
                                </button>
                            ) : (
                                <div className="flex items-center gap-3 py-3">
                                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100">
                                        <MapPin className="h-5 w-5 text-slate-400" />
                                    </span>
                                    <StoreText store={store} />
                                    <span className="shrink-0 text-[11px] font-bold text-slate-400">혜택 정보 없음</span>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            </div>
        </main>
    );
}

function StoreText({ store }: { store: NearbyStore }) {
    return (
        <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-black text-slate-900">{store.name}</span>
            <span className="block truncate text-[12px] font-semibold text-slate-400">
                {formatDistance(store.distanceMeters)} · {store.address}
            </span>
        </span>
    );
}
