// Web Mercator helpers for the slippy-tile map in the nearby store view.

export const TILE_SIZE = 256;

export interface WorldPoint {
    x: number;
    y: number;
}

export const toWorldPoint = (latitude: number, longitude: number, zoom: number): WorldPoint => {
    const scale = TILE_SIZE * 2 ** zoom;
    const sin = Math.sin(latitude * Math.PI / 180);
    return {
        x: (longitude + 180) / 360 * scale,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
    };
};

export const fromWorldPoint = (point: WorldPoint, zoom: number) => {
    const scale = TILE_SIZE * 2 ** zoom;
    const n = Math.PI - 2 * Math.PI * point.y / scale;
    return {
        latitude: 180 / Math.PI * Math.atan(Math.sinh(n)),
        longitude: point.x / scale * 360 - 180,
    };
};

export interface VisibleTile {
    key: string;
    x: number;
    y: number;
    zoom: number;
    // Offset of the tile's top-left corner from the view centre, in pixels.
    left: number;
    top: number;
}

export const getVisibleTiles = (
    center: WorldPoint,
    zoom: number,
    halfWidth: number,
    halfHeight: number,
): VisibleTile[] => {
    const tileCount = 2 ** zoom;
    const minX = Math.floor((center.x - halfWidth) / TILE_SIZE);
    const maxX = Math.floor((center.x + halfWidth) / TILE_SIZE);
    const minY = Math.max(0, Math.floor((center.y - halfHeight) / TILE_SIZE));
    const maxY = Math.min(tileCount - 1, Math.floor((center.y + halfHeight) / TILE_SIZE));
    const tiles: VisibleTile[] = [];
    for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
            const wrappedX = ((x % tileCount) + tileCount) % tileCount;
            tiles.push({
                key: `${zoom}/${x}/${y}`,
                x: wrappedX,
                y,
                zoom,
                left: x * TILE_SIZE - center.x,
                top: y * TILE_SIZE - center.y,
            });
        }
    }
    return tiles;
};

export const formatDistance = (meters: number) =>
    meters < 1000 ? `${Math.round(meters)}m` : `${(meters / 1000).toFixed(1)}km`;

export interface ScreenCluster<T> {
    // Position of the first (closest-first) member; the bubble is drawn there.
    x: number;
    y: number;
    items: T[];
}

// Greedy screen-space clustering: an item joins the first cluster whose anchor is within `radius` px.
// Items should be ordered by priority (e.g. distance) so the nearest store anchors each group.
export const clusterScreenPoints = <T>(
    items: Array<{ item: T; x: number; y: number }>,
    radius: number,
): ScreenCluster<T>[] => {
    const clusters: ScreenCluster<T>[] = [];
    for (const { item, x, y } of items) {
        const cluster = clusters.find(candidate => Math.hypot(candidate.x - x, candidate.y - y) < radius);
        if (cluster) cluster.items.push(item);
        else clusters.push({ x, y, items: [item] });
    }
    return clusters;
};
