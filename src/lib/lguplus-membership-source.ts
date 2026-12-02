// U+ 멤버십 제휴사 API는 전체 건수를 본문이 아니라 `server-paging` 응답 헤더(base64 JSON)로 준다.
export const LGUPLUS_PAGING_HEADER = 'server-paging';

export type LguplusPaging = {
    totalCount: number;
    pageNo: number;
    totalPage: number;
    rowSize: number;
};

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

export function parseLguplusPagingHeader(value: string | null): LguplusPaging | null {
    if (!value) return null;
    try {
        const parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as Record<string, unknown>;
        const { totalCount, pageNo, totalPage, rowSize } = parsed;
        if (!isCount(totalCount) || !isCount(pageNo) || !isCount(totalPage) || !isCount(rowSize)) return null;
        return { totalCount, pageNo, totalPage, rowSize };
    } catch {
        return null;
    }
}

/**
 * 한 번에 받은 U+ 목록이 공식 전체 건수와 맞는지 확인한다. 맞지 않으면 사유를, 맞으면 null을 준다.
 * SKT처럼 공식 전체 건수·쪽수와 받은 고유 제휴사 수가 모두 같아야 완전 수집이다.
 */
export function lguplusListIncompleteReason(
    label: string,
    rows: unknown,
    paging: LguplusPaging | null,
    requestedRowSize: number,
): string | null {
    if (!Array.isArray(rows)) return `${label} 응답이 목록 형식이 아닙니다.`;
    if (!paging) return `${label} 응답에 공식 전체 건수가 없어 끝까지 받았는지 확인할 수 없습니다.`;
    if (paging.rowSize !== requestedRowSize || paging.pageNo !== 1) {
        return `${label} 응답의 쪽 기준값이 요청과 다릅니다.`;
    }
    if (paging.totalPage > 1 || paging.totalCount > requestedRowSize) {
        return `${label} 전체 ${paging.totalCount}건이 한 번에 받을 수 있는 ${requestedRowSize}건을 넘습니다.`;
    }
    const ids = new Set(rows.map(row => (
        row && typeof row === 'object' ? String((row as Record<string, unknown>).urcMbspJncoNo ?? '') : ''
    )));
    ids.delete('');
    if (rows.length !== paging.totalCount || ids.size !== paging.totalCount) {
        return `${label} ${paging.totalCount}건 중 ${ids.size}건만 수집했습니다.`;
    }
    return null;
}
