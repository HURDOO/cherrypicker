import { describe, expect, it } from 'vitest';

import { lguplusListIncompleteReason, parseLguplusPagingHeader } from './lguplus-membership-source';

const header = (value: Record<string, unknown>) => Buffer.from(JSON.stringify(value)).toString('base64');
const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ urcMbspJncoNo: `J${index}` }));

describe('U+ membership list completeness', () => {
    it('reads the official total from the server-paging header', () => {
        // 2026-12-02 공식 응답 헤더 그대로: {"totalCount":167,"pageNo":1,"totalPage":17,"rowSize":10}
        expect(parseLguplusPagingHeader('eyJ0b3RhbENvdW50IjoxNjcsInBhZ2VObyI6MSwidG90YWxQYWdlIjoxNywicm93U2l6ZSI6MTB9'))
            .toEqual({ totalCount: 167, pageNo: 1, totalPage: 17, rowSize: 10 });
        expect(parseLguplusPagingHeader(null)).toBeNull();
        expect(parseLguplusPagingHeader('not-json')).toBeNull();
        expect(parseLguplusPagingHeader(header({ totalCount: '167', pageNo: 1, totalPage: 1, rowSize: 500 }))).toBeNull();
    });

    it('is complete only when every official partner arrived in one page', () => {
        const paging = parseLguplusPagingHeader(header({ totalCount: 3, pageNo: 1, totalPage: 1, rowSize: 500 }));
        expect(lguplusListIncompleteReason('U+', rows(3), paging, 500)).toBeNull();
    });

    it('treats a missing header, short list, duplicates, or overflow as partial', () => {
        const paging = (totalCount: number, totalPage = 1, rowSize = 500) =>
            parseLguplusPagingHeader(header({ totalCount, pageNo: 1, totalPage, rowSize }));

        expect(lguplusListIncompleteReason('U+', rows(3), null, 500)).toContain('공식 전체 건수가 없어');
        expect(lguplusListIncompleteReason('U+', rows(2), paging(3), 500)).toBe('U+ 3건 중 2건만 수집했습니다.');
        expect(lguplusListIncompleteReason('U+', [...rows(2), { urcMbspJncoNo: 'J0' }], paging(3), 500))
            .toBe('U+ 3건 중 2건만 수집했습니다.');
        expect(lguplusListIncompleteReason('U+', rows(500), paging(501, 2), 500)).toContain('501건');
        expect(lguplusListIncompleteReason('U+', rows(3), paging(3, 1, 10), 500)).toContain('기준값');
        expect(lguplusListIncompleteReason('U+', { rows: [] }, paging(0), 500)).toContain('목록 형식');
    });
});
