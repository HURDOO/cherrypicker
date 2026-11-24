import { describe, expect, it } from 'vitest';
import { TILE_SIZE, formatDistance, fromWorldPoint, getVisibleTiles, toWorldPoint } from './mapProjection';

describe('toWorldPoint', () => {
    it('matches the standard slippy tile index', () => {
        // Gangnam station at zoom 16 lies in tile 55892/25394.
        const point = toWorldPoint(37.4979, 127.0276, 16);
        expect(Math.floor(point.x / TILE_SIZE)).toBe(55892);
        expect(Math.floor(point.y / TILE_SIZE)).toBe(25394);
    });

    it('puts the origin at the centre of the world', () => {
        expect(toWorldPoint(0, 0, 0)).toEqual({ x: 128, y: 128 });
    });
});

describe('fromWorldPoint', () => {
    it('inverts toWorldPoint at fractional zoom', () => {
        const point = toWorldPoint(37.4979, 127.0276, 16.4);
        const location = fromWorldPoint(point, 16.4);
        expect(location.latitude).toBeCloseTo(37.4979, 9);
        expect(location.longitude).toBeCloseTo(127.0276, 9);
    });
});

describe('getVisibleTiles', () => {
    it('covers the view around the centre', () => {
        const tiles = getVisibleTiles({ x: 1000, y: 1000 }, 4, 200, 150);
        expect(tiles.map(tile => tile.key)).toEqual([
            '4/3/3', '4/4/3',
            '4/3/4', '4/4/4',
        ]);
        expect(tiles[0]).toMatchObject({ left: 3 * 256 - 1000, top: 3 * 256 - 1000 });
    });
});

describe('formatDistance', () => {
    it('shows metres under a kilometre', () => {
        expect(formatDistance(83.4)).toBe('83m');
        expect(formatDistance(1530)).toBe('1.5km');
    });
});
