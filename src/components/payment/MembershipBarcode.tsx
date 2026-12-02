'use client';

import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { code128Widths, MEMBERSHIP_NUMBER_PATTERN } from '@/utils/code128';
import type { MembershipBarcodeInfo } from '@/utils/paymentAppLinks';

// The membership number is personal, so it stays in this browser and never reaches the server.
const CHANGE_EVENT = 'membership-number-change';
const QUIET_ZONE = 10;

const storageKey = (owner: string, providerId: string) => `membership-number.${owner || 'guest'}.${providerId}`;

function readNumber(key: string): string {
    try {
        const value = localStorage.getItem(key) ?? '';
        return MEMBERSHIP_NUMBER_PATTERN.test(value) ? value : '';
    } catch {
        return '';
    }
}

/** Saves or clears the number. Returns false when the browser refused to store it. */
function writeNumber(key: string, value: string): boolean {
    try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
        return true;
    } catch {
        return false;
    } finally {
        window.dispatchEvent(new Event(CHANGE_EVENT));
    }
}

const subscribe = (onChange: () => void) => {
    window.addEventListener('storage', onChange);
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => {
        window.removeEventListener('storage', onChange);
        window.removeEventListener(CHANGE_EVENT, onChange);
    };
};

export function useMembershipNumber(providerId: string) {
    const owner = useAppStore(state => state.userId);
    const key = storageKey(owner, providerId);
    const number = useSyncExternalStore(subscribe, () => readNumber(key), () => '');
    return { number, save: (value: string) => writeNumber(key, value) };
}

/** Digits in groups of four, the way the apps print them under the barcode. */
const groupDigits = (digits: string) => digits.replace(/(\d{4})(?=\d)/g, '$1 ');

function Barcode({ digits, label }: { digits: string; label: string }) {
    const widths = code128Widths(digits);
    const total = widths.reduce((sum, width) => sum + width, 0) + QUIET_ZONE * 2;
    const starts = widths.reduce<number[]>((list, width, index) => [...list, list[index] + width], [QUIET_ZONE]);
    const bars = widths
        .map((width, index) => `M${starts[index]} 0h${width}v60h-${width}z`)
        .filter((_, index) => index % 2 === 0)
        .join('');
    return (
        <figure className="rounded-xl bg-white px-2 py-4 text-center text-black">
            <svg role="img" aria-label={label} viewBox={`0 0 ${total} 60`} preserveAspectRatio="none"
                className="mx-auto h-24 w-full max-w-sm" shapeRendering="crispEdges" fill="#000">
                <path d={bars} />
            </svg>
            <figcaption className="mt-2 font-mono text-base font-bold tracking-wider tabular-nums">{groupDigits(digits)}</figcaption>
        </figure>
    );
}

/** The saved membership barcode, or a form to save the number printed under it. */
export function MembershipBarcode({ barcode, appLink }: {
    barcode: MembershipBarcodeInfo;
    /** Opens the membership app, for stores that want the app screen or before a number is saved. */
    appLink: ReactNode;
}) {
    const { number, save } = useMembershipNumber(barcode.providerId);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState('');
    const [message, setMessage] = useState('');
    const inputId = useId();

    if (number && !editing) {
        return (
            <div className="space-y-2">
                <Barcode digits={number} label={`내 ${barcode.name} 바코드`} />
                <p className="text-[11px] font-bold leading-relaxed text-slate-600">
                    화면 밝기를 올리면 잘 읽혀요.{appLink && ' 앱 화면만 받는 매장이면 앱에서 열어 주세요.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-4">
                    {appLink}
                    <button type="button" onClick={() => { setDraft(number); setMessage(''); setEditing(true); }}
                        className="min-h-11 text-xs font-bold text-slate-700 underline underline-offset-2">번호 바꾸기</button>
                    <button type="button" onClick={() => save('')}
                        className="min-h-11 text-xs font-bold text-slate-700 underline underline-offset-2">지우기</button>
                </div>
            </div>
        );
    }

    return (
        <form className="space-y-2 rounded-xl border border-slate-200 bg-white p-3" onSubmit={event => {
            event.preventDefault();
            const digits = draft.replace(/[\s-]/g, '');
            if (!MEMBERSHIP_NUMBER_PATTERN.test(digits)) {
                setMessage('바코드 아래 숫자 8~24자리를 입력하세요.');
                return;
            }
            if (!save(digits)) {
                setMessage('이 브라우저에 저장할 수 없어요. 앱에서 열어 주세요.');
                return;
            }
            setMessage('');
            setEditing(false);
        }}>
            <label htmlFor={inputId} className="block text-xs font-extrabold text-slate-800">
                {barcode.name} 바코드 번호
            </label>
            <p className="text-[11px] leading-relaxed text-slate-600">
                앱 바코드 아래 숫자를 한 번 입력하면 다음부터 여기서 바로 보여 드려요. 번호는 이 기기 브라우저에만 저장돼요.
            </p>
            <div className="flex gap-2">
                <input id={inputId} value={draft} onChange={event => setDraft(event.target.value)}
                    inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={30}
                    placeholder="바코드 아래 숫자"
                    className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-base tabular-nums" />
                <button type="submit" className="min-h-11 shrink-0 rounded-lg bg-slate-900 px-4 text-sm font-extrabold text-white">저장</button>
                {editing && <button type="button" onClick={() => { setEditing(false); setMessage(''); }}
                    className="min-h-11 shrink-0 px-2 text-sm font-bold text-slate-600">취소</button>}
            </div>
            {message && <p role="alert" className="text-xs font-bold text-rose-800">{message}</p>}
            {appLink && <div className="text-[11px] leading-relaxed text-slate-600">
                {appLink}
                {barcode.appHint && <p>{barcode.appHint}</p>}
            </div>}
        </form>
    );
}
