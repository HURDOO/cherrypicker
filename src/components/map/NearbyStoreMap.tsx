'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { preconnect } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, LocateFixed, MapPin, Minus, Plus, RefreshCw, X } from 'lucide-react';

import { BrandLogo } from '@/components/design-lab/BrandLogo';
import {
    CONVENIENCE_BRAND_IDS,
    distanceMetersBetween,
    type ConvenienceBrandId,
    type NearbyStore,
    type NearbyStoresResult,
    type StoreLocation,
} from '@/lib/nearby-stores';
import { getPaymentTargetHref } from '@/utils/paymentTarget';
import {
    TILE_SIZE,
    clusterScreenPoints,
    formatDistance,
    fromWorldPoint,
    getVisibleTiles,
    toWorldPoint,
} from '@/utils/mapProjection';

const BRAND_NAMES: Record<ConvenienceBrandId, string> = {
    cu: 'CU',
    gs25: 'GS25',
    seveneleven: '세븐일레븐',
    emart24: '이마트24',
};

const TILE_ORIGIN = 'https://tile.openstreetmap.org';
const DEFAULT_ZOOM = 16;
const MIN_ZOOM = 13;
const MAX_ZOOM = 19;
const TAP_SLOP = 6;
// Refetch stores only when the fix moved this far from the last search point.
const REFETCH_DISTANCE_METERS = 80;
const LAST_CENTER_KEY = 'cherrypicker:map:last-center';

const SHEET_PEEK = 176;
// Pins merge into a numbered bubble only when they overlap by more than about half (pins are 36 px).
const CLUSTER_RADIUS = 20;
const SHEET_TOP_GAP = 72;

type SheetSnap = 'peek' | 'half' | 'full';

type Selection =
    | { kind: 'store'; id: string }
    | { kind: 'cluster'; ids: string[] };

interface MapView extends StoreLocation {
    zoom: number;
}

type StoresState =
    | { status: 'idle' }
    | { status: 'loading'; previous?: NearbyStoresResult }
    | { status: 'ready'; result: NearbyStoresResult }
    | { status: 'error'; message: string };

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

// A ~100 m rounded centre, kept only in this browser so the next visit can draw the map at once.
const readLastCenter = (): StoreLocation | undefined => {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(LAST_CENTER_KEY) ?? 'null') as unknown;
        if (
            parsed && typeof parsed === 'object' &&
            'latitude' in parsed && typeof parsed.latitude === 'number' &&
            'longitude' in parsed && typeof parsed.longitude === 'number'
        ) {
            return { latitude: parsed.latitude, longitude: parsed.longitude };
        }
    } catch {
        // Storage can be unavailable; the map then waits for the first fix.
    }
    return undefined;
};

const writeLastCenter = (location: StoreLocation) => {
    try {
        window.localStorage.setItem(LAST_CENTER_KEY, JSON.stringify({
            latitude: Math.round(location.latitude * 1000) / 1000,
            longitude: Math.round(location.longitude * 1000) / 1000,
        }));
    } catch {
        // Ignore: only a convenience for the next visit.
    }
};

const describeLocationError = (error: GeolocationPositionError | undefined) => {
    if (!error) return '이 기기에서는 위치 기능을 사용할 수 없습니다.';
    if (error.code === error.PERMISSION_DENIED) {
        return '주변 편의점을 보려면 브라우저에서 위치 권한을 허용해 주세요.';
    }
    return '현재 위치를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.';
};

interface Point {
    x: number;
    y: number;
}

interface Gesture {
    anchor: StoreLocation;
    startZoom: number;
    startSpread: number;
    startCentroid: Point;
    moved: boolean;
}

const getCentroid = (points: Point[]): Point => ({
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
});

const getSpread = (points: Point[]) => points.length < 2
    ? 0
    : Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);

export function NearbyStoreMap() {
    preconnect(TILE_ORIGIN);
    const router = useRouter();

    const [view, setView] = useState<MapView | undefined>(() => {
        const last = readLastCenter();
        return last ? { ...last, zoom: DEFAULT_ZOOM } : undefined;
    });
    const viewRef = useRef(view);
    const [userLocation, setUserLocation] = useState<StoreLocation>();
    const [locationError, setLocationError] = useState<string>();
    const [isFollowing, setIsFollowing] = useState(true);
    const followingRef = useRef(isFollowing);
    const [storesState, setStoresState] = useState<StoresState>({ status: 'idle' });
    const searchOrigin = useRef<StoreLocation>(undefined);
    const requestSeq = useRef(0);
    const [brandFilter, setBrandFilter] = useState<ConvenienceBrandId | null>(null);
    const [selection, setSelection] = useState<Selection | null>(null);

    const rootRef = useRef<HTMLElement>(null);
    const [size, setSize] = useState({ width: 0, height: 0 });

    const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
    const [sheetDrag, setSheetDrag] = useState<{ startY: number; startHeight: number; height: number; startedAt: number }>();

    useEffect(() => {
        viewRef.current = view;
        followingRef.current = isFollowing;
    });

    const fetchStores = useCallback(async (origin: StoreLocation) => {
        const seq = ++requestSeq.current;
        searchOrigin.current = origin;
        setStoresState(current => ({
            status: 'loading',
            previous: current.status === 'ready' ? current.result
                : current.status === 'loading' ? current.previous : undefined,
        }));
        try {
            const params = new URLSearchParams({
                lat: String(origin.latitude),
                lng: String(origin.longitude),
            });
            const response = await fetch(`/api/nearby-stores?${params}`, { cache: 'no-store' });
            const body = await response.json() as NearbyStoresResult & { error?: string };
            if (!response.ok) throw new Error(body.error || '주변 매장을 불러오지 못했습니다.');
            if (seq === requestSeq.current) setStoresState({ status: 'ready', result: body });
        } catch (error) {
            if (seq !== requestSeq.current) return;
            setStoresState({
                status: 'error',
                message: error instanceof Error ? error.message : '주변 매장을 불러오지 못했습니다.',
            });
        }
    }, []);

    const handleFix = useCallback((position: GeolocationPosition) => {
        const location = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
        };
        setUserLocation(location);
        setLocationError(undefined);
        writeLastCenter(location);
        if (followingRef.current || !viewRef.current) {
            setView(current => ({ ...location, zoom: current?.zoom ?? DEFAULT_ZOOM }));
        }
        const origin = searchOrigin.current;
        if (!origin || distanceMetersBetween(origin, location) > REFETCH_DISTANCE_METERS) {
            void fetchStores(location);
        }
    }, [fetchStores]);

    useEffect(() => {
        // Show stores for the remembered spot while the real fix is on its way.
        const last = readLastCenter();
        if (last) void fetchStores(last);

        if (!('geolocation' in navigator)) {
            setLocationError(describeLocationError(undefined));
            return;
        }
        let hasFix = false;
        const onFix = (position: GeolocationPosition) => {
            hasFix = true;
            handleFix(position);
        };
        const onError = (error: GeolocationPositionError) => {
            if (!hasFix || error.code === error.PERMISSION_DENIED) {
                setLocationError(describeLocationError(error));
            }
        };
        // A quick coarse fix (Wi-Fi, cell or a recent one) first, then GPS refines it.
        navigator.geolocation.getCurrentPosition(onFix, onError, {
            enableHighAccuracy: false,
            timeout: 8_000,
            maximumAge: 300_000,
        });
        const watchId = navigator.geolocation.watchPosition(onFix, onError, {
            enableHighAccuracy: true,
            timeout: 20_000,
            maximumAge: 10_000,
        });
        return () => navigator.geolocation.clearWatch(watchId);
    }, [fetchStores, handleFix]);

    useEffect(() => {
        const element = rootRef.current;
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => {
            setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const sheetHeights: Record<SheetSnap, number> = {
        peek: SHEET_PEEK,
        half: Math.max(SHEET_PEEK, Math.round(size.height * 0.5)),
        full: Math.max(SHEET_PEEK, size.height - SHEET_TOP_GAP),
    };
    const sheetHeight = sheetDrag?.height ?? sheetHeights[sheetSnap];

    // The map's focal point sits in the area above the collapsed sheet.
    const focal = { x: size.width / 2, y: Math.max(0, (size.height - SHEET_PEEK) / 2) };

    const result = storesState.status === 'ready'
        ? storesState.result
        : storesState.status === 'loading' ? storesState.previous : undefined;
    const stores = useMemo(() => {
        const list = result?.stores ?? [];
        if (!userLocation) return list;
        return list
            .map(store => ({ ...store, distanceMeters: distanceMetersBetween(userLocation, store) }))
            .sort((a, b) => a.distanceMeters - b.distanceMeters);
    }, [result, userLocation]);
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
    const selectedStore = selection?.kind === 'store'
        ? stores.find(store => store.id === selection.id)
        : undefined;
    const clusterStores = selection?.kind === 'cluster'
        ? stores.filter(store => selection.ids.includes(store.id))
        : [];

    const openBrand = (brandId: ConvenienceBrandId) => {
        router.push(getPaymentTargetHref('/', { kind: 'BRAND', brandId, label: BRAND_NAMES[brandId] }));
    };

    // ---- Map gestures: one pointer pans, two pointers pinch around their midpoint. ----
    const pointers = useRef(new Map<number, Point>());
    const gesture = useRef<Gesture>(undefined);

    const toLocal = (event: { clientX: number; clientY: number }): Point => {
        const rect = rootRef.current?.getBoundingClientRect();
        return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
    };

    const locationAt = (point: Point, current: MapView): StoreLocation => {
        const center = toWorldPoint(current.latitude, current.longitude, current.zoom);
        return fromWorldPoint({
            x: center.x + point.x - focal.x,
            y: center.y + point.y - focal.y,
        }, current.zoom);
    };

    const viewKeeping = (anchor: StoreLocation, point: Point, zoom: number): MapView => {
        const anchorWorld = toWorldPoint(anchor.latitude, anchor.longitude, zoom);
        return {
            ...fromWorldPoint({
                x: anchorWorld.x - (point.x - focal.x),
                y: anchorWorld.y - (point.y - focal.y),
            }, zoom),
            zoom,
        };
    };

    const startGesture = (moved: boolean) => {
        const current = viewRef.current;
        const points = [...pointers.current.values()];
        if (!current || points.length === 0) {
            gesture.current = undefined;
            return;
        }
        const centroid = getCentroid(points);
        gesture.current = {
            anchor: locationAt(centroid, current),
            startZoom: current.zoom,
            startSpread: getSpread(points),
            startCentroid: centroid,
            moved,
        };
    };

    const applyView = (next: MapView) => {
        viewRef.current = next;
        setView(next);
    };

    const onMapPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        pointers.current.set(event.pointerId, toLocal(event));
        startGesture(pointers.current.size > 1 || (gesture.current?.moved ?? false));
    };

    const onMapPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!pointers.current.has(event.pointerId)) return;
        pointers.current.set(event.pointerId, toLocal(event));
        const current = gesture.current;
        if (!current) return;
        const points = [...pointers.current.values()];
        const centroid = getCentroid(points);
        if (!current.moved) {
            const travel = Math.hypot(centroid.x - current.startCentroid.x, centroid.y - current.startCentroid.y);
            if (travel < TAP_SLOP) return;
            current.moved = true;
        }
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.setPointerCapture(event.pointerId);
        }
        const spread = getSpread(points);
        const zoom = points.length >= 2 && current.startSpread > 0
            ? clampZoom(current.startZoom + Math.log2(spread / current.startSpread))
            : current.startZoom;
        setIsFollowing(false);
        followingRef.current = false;
        applyView(viewKeeping(current.anchor, centroid, zoom));
    };

    const onMapPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
        pointers.current.delete(event.pointerId);
        if (pointers.current.size > 0) {
            startGesture(true);
            return;
        }
        // Keep the drag flag until the click that follows pointerup has been handled.
        const ended = gesture.current;
        window.setTimeout(() => {
            if (gesture.current === ended) gesture.current = undefined;
        });
    };

    const zoomAround = (point: Point, nextZoom: number) => {
        const current = viewRef.current;
        if (!current) return;
        applyView(viewKeeping(locationAt(point, current), point, clampZoom(nextZoom)));
    };

    const onMapWheel = (event: React.WheelEvent<HTMLDivElement>) => {
        const current = viewRef.current;
        if (!current) return;
        zoomAround(toLocal(event), current.zoom - event.deltaY / 300);
    };

    const onMapDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
        const current = viewRef.current;
        if (!current) return;
        zoomAround(toLocal(event), Math.round(current.zoom) + 1);
    };

    const changeZoom = (delta: number) => {
        const current = viewRef.current;
        if (!current) return;
        zoomAround(focal, Math.round(current.zoom) + delta);
    };

    const recenter = () => {
        setIsFollowing(true);
        followingRef.current = true;
        if (userLocation) applyView({ ...userLocation, zoom: viewRef.current?.zoom ?? DEFAULT_ZOOM });
    };

    const refresh = () => {
        recenter();
        const origin = userLocation ?? (view && { latitude: view.latitude, longitude: view.longitude });
        if (origin) void fetchStores(origin);
    };

    const selectMarker = (store: NearbyStore) => {
        if (gesture.current?.moved) return;
        setSelection({ kind: 'store', id: store.id });
        setSheetSnap('peek');
    };

    const selectCluster = (members: NearbyStore[]) => {
        if (gesture.current?.moved) return;
        setSelection({ kind: 'cluster', ids: members.map(store => store.id) });
        setSheetSnap('half');
    };

    const clearSelection = () => {
        setSelection(null);
        setSheetSnap('peek');
    };

    const onMapClick = (event: React.MouseEvent<HTMLDivElement>) => {
        if (gesture.current?.moved || (event.target as HTMLElement).closest('button')) return;
        if (selection) clearSelection();
    };

    // ---- Bottom sheet drag ----
    const onSheetPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if ((event.target as HTMLElement).closest('button')) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setSheetDrag({
            startY: event.clientY,
            startHeight: sheetHeight,
            height: sheetHeight,
            startedAt: event.timeStamp,
        });
    };
    const onSheetPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!sheetDrag) return;
        const height = Math.min(
            sheetHeights.full,
            Math.max(SHEET_PEEK - 40, sheetDrag.startHeight - (event.clientY - sheetDrag.startY)),
        );
        setSheetDrag({ ...sheetDrag, height });
    };
    const onSheetPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!sheetDrag) return;
        const moved = sheetDrag.startY - event.clientY;
        const velocity = moved / Math.max(1, event.timeStamp - sheetDrag.startedAt);
        const order: SheetSnap[] = ['peek', 'half', 'full'];
        let next: SheetSnap;
        if (Math.abs(moved) < TAP_SLOP) {
            // A tap on the handle toggles between collapsed and half.
            next = sheetSnap === 'peek' ? 'half' : 'peek';
        } else if (Math.abs(velocity) > 0.5) {
            const index = order.indexOf(sheetSnap) + (velocity > 0 ? 1 : -1);
            next = order[Math.min(order.length - 1, Math.max(0, index))];
        } else {
            next = order.reduce((best, snap) =>
                Math.abs(sheetHeights[snap] - sheetDrag.height) < Math.abs(sheetHeights[best] - sheetDrag.height)
                    ? snap : best);
        }
        setSheetSnap(next);
        setSheetDrag(undefined);
    };

    // ---- Rendering geometry ----
    const tileZoom = view ? Math.round(view.zoom) : DEFAULT_ZOOM;
    const tileScale = view ? 2 ** (view.zoom - tileZoom) : 1;
    const tiles = view && size.width > 0
        ? getVisibleTiles(
            toWorldPoint(view.latitude, view.longitude, tileZoom),
            tileZoom,
            Math.max(focal.x, size.width - focal.x) / tileScale,
            Math.max(focal.y, size.height - focal.y) / tileScale,
        )
        : [];
    const centerWorld = view && toWorldPoint(view.latitude, view.longitude, view.zoom);
    const project = (location: StoreLocation) => {
        if (!view || !centerWorld) return { x: 0, y: 0 };
        const point = toWorldPoint(location.latitude, location.longitude, view.zoom);
        return { x: focal.x + point.x - centerWorld.x, y: focal.y + point.y - centerWorld.y };
    };
    const userPoint = userLocation && project(userLocation);
    const isOnScreen = (point: { x: number; y: number }) =>
        point.x > -40 && point.x < size.width + 40 && point.y > -20 && point.y < size.height + 60;
    const clusters = view
        ? clusterScreenPoints(
            visibleStores
                .filter(store => store.id !== selectedStore?.id)
                .map(store => ({ item: store, ...project(store) }))
                .filter(isOnScreen),
            CLUSTER_RADIUS,
        )
        : [];
    const selectedPoint = view && selectedStore ? project(selectedStore) : undefined;
    const isBusy = storesState.status === 'loading' || (!userLocation && !locationError);
    const controlsBottom = Math.min(sheetHeight, sheetHeights.half) + 12;

    return (
        <main ref={rootRef} className="fixed inset-0 mx-auto max-w-md overflow-hidden bg-[#f2efe9]">
            <div
                className="absolute inset-0 touch-none select-none"
                onPointerDown={onMapPointerDown}
                onPointerMove={onMapPointerMove}
                onPointerUp={onMapPointerEnd}
                onPointerCancel={onMapPointerEnd}
                onWheel={onMapWheel}
                onDoubleClick={onMapDoubleClick}
                onClick={onMapClick}
            >
                {tiles.map(tile => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        key={tile.key}
                        src={`${TILE_ORIGIN}/${tile.zoom}/${tile.x}/${tile.y}.png`}
                        alt=""
                        draggable={false}
                        decoding="async"
                        className="pointer-events-none absolute max-w-none"
                        style={{
                            left: focal.x + tile.left * tileScale,
                            top: focal.y + tile.top * tileScale,
                            // Half a pixel of overlap hides seams between scaled tiles.
                            width: TILE_SIZE * tileScale + 0.5,
                            height: TILE_SIZE * tileScale + 0.5,
                        }}
                    />
                ))}

                {clusters.map(cluster => cluster.items.length === 1 ? (
                    <StorePin
                        key={cluster.items[0].id}
                        store={cluster.items[0]}
                        point={cluster}
                        onSelect={() => selectMarker(cluster.items[0])}
                    />
                ) : (
                    <button
                        key={`cluster-${cluster.items[0].id}`}
                        type="button"
                        onClick={() => selectCluster(cluster.items)}
                        aria-label={`매장 ${cluster.items.length}곳 모여 있음, 목록 보기`}
                        className="absolute -translate-x-1/2 -translate-y-full"
                        style={{ left: cluster.x, top: cluster.y }}
                    >
                        <span className="flex flex-col items-center">
                            <span className="flex h-10 min-w-10 items-center justify-center rounded-full border-2 border-white bg-slate-900 px-2 text-[15px] font-black text-white shadow-md">
                                {cluster.items.length}
                            </span>
                            <span className="h-2 w-0.5 bg-slate-700" />
                        </span>
                    </button>
                ))}

                {selectedStore && selectedPoint && (
                    <StorePin
                        store={selectedStore}
                        point={selectedPoint}
                        selected
                        onSelect={() => undefined}
                    />
                )}

                {userPoint && (
                    <span
                        aria-label="내 위치"
                        className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-blue-600 shadow-[0_0_0_6px_rgba(37,99,235,0.2)]"
                        style={{ left: userPoint.x, top: userPoint.y }}
                    />
                )}

                {!view && (
                    <div className="absolute inset-x-0 top-1/3 text-center text-[13px] font-bold text-slate-500">
                        {locationError ?? '현재 위치를 확인하고 있어요'}
                    </div>
                )}
            </div>

            <header className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 pt-[max(12px,env(safe-area-inset-top))]">
                <Link
                    href="/"
                    aria-label="홈으로"
                    className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 shadow-md"
                >
                    <ChevronLeft className="h-5 w-5" />
                </Link>
                <h1 className="rounded-full bg-white px-4 py-2 text-[15px] font-black tracking-[-0.02em] text-slate-950 shadow-md">
                    내 주변 편의점
                </h1>
                <button
                    type="button"
                    onClick={refresh}
                    aria-label="다시 찾기"
                    className="pointer-events-auto ml-auto flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-600 shadow-md"
                >
                    <RefreshCw className={clsx('h-[18px] w-[18px]', isBusy && 'animate-spin')} />
                </button>
            </header>

            {view && sheetSnap !== 'full' && (
                <div
                    className="absolute right-3 flex flex-col gap-2"
                    style={{ bottom: controlsBottom }}
                >
                    <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow">
                        <button type="button" aria-label="확대" onClick={() => changeZoom(1)} className="flex h-10 w-10 items-center justify-center text-slate-700">
                            <Plus className="h-4 w-4" />
                        </button>
                        <button type="button" aria-label="축소" onClick={() => changeZoom(-1)} className="flex h-10 w-10 items-center justify-center border-t border-slate-200 text-slate-700">
                            <Minus className="h-4 w-4" />
                        </button>
                    </div>
                    {userLocation && (
                        <button
                            type="button"
                            aria-label="내 위치로"
                            onClick={recenter}
                            className={clsx(
                                'flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white shadow',
                                isFollowing ? 'text-blue-600' : 'text-slate-600',
                            )}
                        >
                            <LocateFixed className="h-4 w-4" />
                        </button>
                    )}
                </div>
            )}
            {view && (
                <a
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noreferrer"
                    className="absolute left-2 rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-slate-600"
                    style={{ bottom: Math.min(sheetHeight, sheetHeights.half) + 6 }}
                >
                    © OpenStreetMap
                </a>
            )}

            <section
                aria-label="주변 편의점 목록"
                className={clsx(
                    'absolute inset-x-0 bottom-0 flex flex-col rounded-t-3xl bg-white shadow-[0_-8px_24px_rgba(15,23,42,0.14)]',
                    !sheetDrag && 'transition-[height] duration-200 ease-out',
                )}
                style={{ height: sheetHeight }}
            >
                {selectedStore ? (
                    <SelectedStoreCard
                        store={selectedStore}
                        onOpen={openBrand}
                        onClose={clearSelection}
                    />
                ) : (
                <>
                <div
                    className="shrink-0 cursor-grab touch-none px-5 pb-2 pt-2.5"
                    onPointerDown={onSheetPointerDown}
                    onPointerMove={onSheetPointerMove}
                    onPointerUp={onSheetPointerUp}
                    onPointerCancel={onSheetPointerUp}
                >
                    <div className="mx-auto h-1.5 w-10 rounded-full bg-slate-300" />
                    <div className="mt-2.5 flex items-baseline justify-between">
                        <h2 className="text-[16px] font-black tracking-[-0.02em] text-slate-950">
                            {selection?.kind === 'cluster'
                                ? `이곳 매장 ${clusterStores.length}곳`
                                : stores.length > 0 ? `500m 안 편의점 ${stores.length}곳` : '주변 편의점'}
                        </h2>
                        {selection?.kind === 'cluster' ? (
                            <button
                                type="button"
                                aria-label="모인 매장 닫기"
                                onClick={clearSelection}
                                className="-my-2 -mr-2 flex h-9 w-9 items-center justify-center rounded-full text-slate-500"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        ) : stores.length > 0 && (
                            <span className="text-[11px] font-bold text-slate-400">가까운 순</span>
                        )}
                    </div>
                </div>

                {selection?.kind !== 'cluster' && brandCounts.length > 0 && (
                    <div className="shrink-0 overflow-x-auto px-5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        <div role="tablist" aria-label="편의점 브랜드" className="flex w-max gap-2">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={brandFilter === null}
                                onClick={() => setBrandFilter(null)}
                                className={clsx(
                                    'h-9 rounded-full border px-3.5 text-[13px] font-black',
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
                                        'h-9 rounded-full border px-3.5 text-[13px] font-black',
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

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(16px,env(safe-area-inset-bottom))]">
                    {result?.source === 'sample' && (
                        <p className="mt-1 rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-800">
                            개발용 예시 매장입니다. 실제 매장은 카카오 API 키를 설정하면 보입니다.
                        </p>
                    )}
                    {(storesState.status === 'error' || (locationError && !view)) && (
                        <div className="mt-2 rounded-2xl bg-slate-50 p-4 text-center">
                            <p className="text-[13px] font-bold text-slate-700">
                                {storesState.status === 'error' ? storesState.message : locationError}
                            </p>
                            <button
                                type="button"
                                onClick={refresh}
                                className="mt-3 h-10 rounded-full bg-slate-900 px-5 text-[13px] font-black text-white"
                            >
                                다시 시도
                            </button>
                        </div>
                    )}
                    {storesState.status === 'ready' && stores.length === 0 && (
                        <p className="mt-4 text-center text-[13px] font-bold text-slate-500">
                            500m 안에 편의점이 없어요.
                        </p>
                    )}
                    {!result && storesState.status !== 'error' && !locationError && (
                        <p className="mt-4 text-center text-[13px] font-bold text-slate-400">
                            주변 편의점을 찾고 있어요
                        </p>
                    )}

                    <ul className="divide-y divide-slate-100">
                        {(selection?.kind === 'cluster' ? clusterStores : visibleStores).map(store => (
                            <li key={store.id}>
                                <StoreRow store={store} onOpen={openBrand} />
                            </li>
                        ))}
                    </ul>
                </div>
                </>
                )}
            </section>
        </main>
    );
}

function StorePin({
    store,
    point,
    selected = false,
    onSelect,
}: {
    store: NearbyStore;
    point: { x: number; y: number };
    selected?: boolean;
    onSelect: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onSelect}
            aria-label={`${store.name} ${formatDistance(store.distanceMeters)}`}
            aria-pressed={selected}
            className={clsx('absolute -translate-x-1/2 -translate-y-full', selected && 'z-10')}
            style={{ left: point.x, top: point.y }}
        >
            <span className="flex flex-col items-center">
                {store.brandId ? (
                    <BrandLogo
                        brand={{ id: store.brandId, name: BRAND_NAMES[store.brandId] }}
                        className={clsx(
                            'rounded-full text-[11px] shadow-md',
                            selected
                                ? 'h-12 w-12 border-[3px] border-blue-600'
                                : 'h-9 w-9 border-2 border-white',
                        )}
                        imageClassName="p-1"
                    />
                ) : (
                    <span className={clsx(
                        'flex items-center justify-center rounded-full bg-slate-400 shadow',
                        selected ? 'h-10 w-10 border-[3px] border-blue-600' : 'h-7 w-7 border-2 border-white',
                    )}>
                        <MapPin className="h-3.5 w-3.5 text-white" />
                    </span>
                )}
                <span className={clsx('w-0.5', selected ? 'h-3 bg-blue-600' : 'h-2 bg-slate-700')} />
            </span>
        </button>
    );
}

function SelectedStoreCard({
    store,
    onOpen,
    onClose,
}: {
    store: NearbyStore;
    onOpen: (brandId: ConvenienceBrandId) => void;
    onClose: () => void;
}) {
    const brandId = store.brandId;
    return (
        <div className="px-5 pb-[max(16px,env(safe-area-inset-bottom))] pt-2.5">
            <div className="mx-auto h-1.5 w-10 rounded-full bg-slate-300" />
            <div className="mt-3 flex items-start gap-3">
                {brandId ? (
                    <BrandLogo
                        brand={{ id: brandId, name: BRAND_NAMES[brandId] }}
                        className="h-12 w-12 shrink-0 rounded-2xl border border-slate-100"
                        imageClassName="p-1.5"
                    />
                ) : (
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-100">
                        <MapPin className="h-5 w-5 text-slate-400" />
                    </span>
                )}
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] font-black tracking-[-0.02em] text-slate-950">
                        {store.name}
                    </span>
                    <span className="block truncate text-[12px] font-semibold text-slate-500">
                        {formatDistance(store.distanceMeters)} · {store.address}
                    </span>
                </span>
                <button
                    type="button"
                    aria-label="매장 정보 닫기"
                    onClick={onClose}
                    className="-mr-2 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500"
                >
                    <X className="h-5 w-5" />
                </button>
            </div>
            {brandId ? (
                <button
                    type="button"
                    onClick={() => onOpen(brandId)}
                    className="mt-3 flex h-12 w-full items-center justify-center gap-1 rounded-2xl bg-blue-600 text-[15px] font-black text-white"
                >
                    {BRAND_NAMES[brandId]} 혜택 보기
                    <ChevronRight className="h-4 w-4" />
                </button>
            ) : (
                <p className="mt-3 flex h-12 items-center justify-center rounded-2xl bg-slate-100 text-[13px] font-bold text-slate-500">
                    이 매장은 혜택 정보가 없어요
                </p>
            )}
        </div>
    );
}

function StoreRow({
    store,
    onOpen,
}: {
    store: NearbyStore;
    onOpen: (brandId: ConvenienceBrandId) => void;
}) {
    const brandId = store.brandId;
    if (!brandId) {
        return (
            <div className="flex items-center gap-3 py-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100">
                    <MapPin className="h-5 w-5 text-slate-400" />
                </span>
                <StoreText store={store} />
                <span className="shrink-0 text-[11px] font-bold text-slate-400">혜택 정보 없음</span>
            </div>
        );
    }
    return (
        <button
            type="button"
            onClick={() => onOpen(brandId)}
            className="flex w-full items-center gap-3 py-3 text-left"
        >
            <BrandLogo
                brand={{ id: brandId, name: BRAND_NAMES[brandId] }}
                className="h-11 w-11 shrink-0 rounded-2xl border border-slate-100"
                imageClassName="p-1.5"
            />
            <StoreText store={store} />
            <span className="flex shrink-0 items-center gap-0.5 text-[12px] font-black text-blue-600">
                혜택 보기
                <ChevronRight className="h-4 w-4" />
            </span>
        </button>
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
