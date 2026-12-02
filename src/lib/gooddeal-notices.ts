import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
    OpenAIStructuredResponseClient,
    resolveOpenAIReasoningEffort,
} from './openai-responses';
import type { StructuredResponseClient } from './structured-response';

/**
 * Conditions read from a brand's GoodDeal notice (`<브랜드> 유의사항`). Every field narrows the
 * discount or only informs, so a wrong reading can make an amount smaller, never larger.
 */
export interface GoodDealNoticeAnalysis {
    noticeHash: string;
    provider: string;
    model?: string;
    /** The notice says other partner discounts (card, telecom, coupons) cannot be combined. */
    noStacking?: { quote: string };
    /** Largest payment per use, in won. */
    maxPayment?: { amount: number; quote: string };
    /** Items the voucher cannot buy, as written in the notice. */
    excludedItems: string[];
    /** Stores or store types where the voucher does not work, as written in the notice. */
    excludedStores: string[];
}

export interface GoodDealNoticeProvider {
    id: string;
    model?: string;
    extract(input: { brand: string; notices: string[] }): Promise<unknown>;
}

const MAX_NOTICE_LINES = 30;
const MAX_NOTICE_LENGTH = 500;
const MAX_PAYMENT_RANGE = { min: 1_000, max: 10_000_000 };
const MAX_NAME_LENGTH = 30;
// The phone drops these lines; the server checks again before storing any notice text.
const PERSONAL = ['님', '계좌', '잔액', '보유', '비밀번호', '인증번호'];
const HAS_LETTER = /[가-힣A-Za-z]/;

const normalize = (value: string) => value
    .normalize('NFKC')
    .replace(/[\s ]+/g, ' ')
    .trim()
    .toLocaleLowerCase('ko-KR');

/** Whether a notice line is fit to leave the phone: public terms text, no personal data or codes. */
export function isPublicNoticeLine(line: string) {
    if (!line || line.length > MAX_NOTICE_LENGTH || line !== line.trim()) return false;
    if (PERSONAL.some(marker => line.includes(marker))) return false;
    if ((line.replace(/[\s-]/g, '').match(/\d+/g) ?? []).some(digits => digits.length > 7)) return false;
    return HAS_LETTER.test(line);
}

export const isNoticeList = (value: unknown): value is string[] => (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_NOTICE_LINES &&
    value.every(line => typeof line === 'string' && isPublicNoticeLine(line))
);

export const goodDealNoticeHash = (notices: string[]) => createHash('sha256')
    .update(notices.map(normalize).join('\n'))
    .digest('hex');

export const goodDealNoticeSchema = z.object({
    stacking: z.object({
        status: z.enum(['NOT_ALLOWED', 'PARTIAL', 'ALLOWED', 'NOT_STATED']),
        quote: z.string(),
    }).strict(),
    maxPayment: z.object({
        amount: z.number().int().nullable(),
        quote: z.string(),
    }).strict(),
    excludedItems: z.array(z.object({ name: z.string(), quote: z.string() }).strict()).max(20),
    excludedStores: z.array(z.object({ name: z.string(), quote: z.string() }).strict()).max(20),
}).strict();

/** Amount spellings that may appear in a quote for `amount`: 500000, 500,000, 50만. */
const amountSpellings = (amount: number) => [
    String(amount),
    amount.toLocaleString('ko-KR'),
    ...(amount % 10_000 === 0 ? [`${amount / 10_000}만`] : []),
];

/**
 * Keeps only what the notice text itself supports: each quote must be copied from the notice,
 * each name must appear in its quote, and the amount must be written in its quote.
 */
export function validateGoodDealNoticeOutput(
    value: unknown,
    notices: string[],
    provider: Pick<GoodDealNoticeProvider, 'id' | 'model'>,
): GoodDealNoticeAnalysis {
    const output = goodDealNoticeSchema.parse(value);
    const text = normalize(notices.join('\n'));
    const quoted = (quote: string) => normalize(quote).length >= 4 && text.includes(normalize(quote));
    const named = (entry: { name: string; quote: string }) => (
        entry.name.trim().length > 0 &&
        entry.name.trim().length <= MAX_NAME_LENGTH &&
        quoted(entry.quote) &&
        normalize(entry.quote).includes(normalize(entry.name))
    );
    const amount = output.maxPayment.amount;
    const compactQuote = normalize(output.maxPayment.quote).replace(/\s/g, '');
    const maxPaymentValid = amount !== null &&
        amount >= MAX_PAYMENT_RANGE.min && amount <= MAX_PAYMENT_RANGE.max &&
        quoted(output.maxPayment.quote) &&
        amountSpellings(amount).some(spelling => compactQuote.includes(spelling));
    return {
        noticeHash: goodDealNoticeHash(notices),
        provider: provider.id,
        ...(provider.model && { model: provider.model }),
        ...(output.stacking.status === 'NOT_ALLOWED' && quoted(output.stacking.quote) && {
            noStacking: { quote: output.stacking.quote.trim() },
        }),
        ...(maxPaymentValid && { maxPayment: { amount: amount!, quote: output.maxPayment.quote.trim() } }),
        excludedItems: [...new Set(output.excludedItems.filter(named).map(entry => entry.name.trim()))],
        excludedStores: [...new Set(output.excludedStores.filter(named).map(entry => entry.name.trim()))],
    };
}

export class OpenAIGoodDealNoticeProvider implements GoodDealNoticeProvider {
    readonly id: string;
    readonly model: string;
    private readonly client: StructuredResponseClient;

    constructor(options: { apiKey: string; model?: string } | { client: StructuredResponseClient }) {
        this.client = 'client' in options ? options.client : new OpenAIStructuredResponseClient({
            apiKey: options.apiKey,
            model: options.model,
            timeoutMs: 30_000,
            maxRetries: 1,
        });
        this.id = this.client.provider;
        this.model = this.client.model;
    }

    async extract(input: { brand: string; notices: string[] }) {
        const instructions = [
            '당신은 카카오페이 굿딜 상품권의 브랜드 유의사항에서 결제 조건을 뽑는 파서입니다.',
            '입력된 유의사항 문장만 근거로 쓰고, 브랜드 상식이나 추측을 더하지 마세요.',
            'quote에는 유의사항 문장을 한 글자도 바꾸지 말고 그대로 복사하세요. 해당 내용이 없으면 빈 문자열로 두세요.',
            'stacking: 카드·통신사·제휴 할인이나 쿠폰과 함께 쓸 수 없다고 하면 NOT_ALLOWED, 일부만 함께 쓸 수 있으면 PARTIAL, 함께 쓸 수 있다고만 하면 ALLOWED, 말이 없으면 NOT_STATED입니다.',
            'maxPayment: 1회 결제(사용)할 수 있는 최대 금액을 원 단위 정수로 쓰고, 없으면 null입니다. 할인액 한도와 헷갈리지 마세요.',
            'excludedItems: 살 수 없는 품목을 원문 표기 그대로 하나씩 넣으세요(예: 담배, 복권).',
            'excludedStores: 쓸 수 없거나 제한되는 매장·장소를 원문 표기 그대로 하나씩 넣으세요(예: 휴게소, 공항).',
        ].join('\n');
        return this.client.parse({
            schema: goodDealNoticeSchema,
            schemaName: 'gooddeal_notice_conditions',
            instructions,
            input: `브랜드: ${input.brand}\n\n유의사항:\n${input.notices.join('\n')}`,
            reasoningEffort: resolveOpenAIReasoningEffort(process.env.PROMOTION_AI_REASONING_EFFORT, 'low'),
            maxOutputTokens: 2_000,
        });
    }
}

const configuredInteger = (value: string | undefined, fallback: number, max: number) => {
    const configured = Number(value ?? fallback);
    return Number.isSafeInteger(configured) && configured >= 0 && configured <= max ? configured : fallback;
};

export const goodDealNoticeMaxCalls = () => configuredInteger(process.env.PROMOTION_GOODDEAL_AI_MAX_CALLS, 10, 50);

export function createGoodDealNoticeProvider(): GoodDealNoticeProvider | undefined {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    return apiKey ? new OpenAIGoodDealNoticeProvider({
        apiKey,
        model: process.env.PROMOTION_GOODDEAL_AI_MODEL ||
            process.env.PROMOTION_AI_MODEL ||
            process.env.OPENAI_MODEL,
    }) : undefined;
}

type AnalysisHolder = { noticeAnalysis?: unknown; carried?: { noticeAnalysis?: unknown } };

/** Readings already stored in earlier GoodDeal documents, by notice hash. */
const storedAnalyses = (history: string[]) => {
    const analyses = new Map<string, GoodDealNoticeAnalysis>();
    history.forEach(rawContent => {
        try {
            const value = JSON.parse(rawContent) as { items?: AnalysisHolder[] };
            (value.items ?? []).forEach(item => {
                [item.noticeAnalysis, item.carried?.noticeAnalysis].forEach(analysis => {
                    const hash = (analysis as GoodDealNoticeAnalysis | undefined)?.noticeHash;
                    if (typeof hash === 'string' && !analyses.has(hash)) {
                        analyses.set(hash, analysis as GoodDealNoticeAnalysis);
                    }
                });
            });
        } catch {
            // A document that is not JSON has no readings to reuse.
        }
    });
    return analyses;
};

export interface GoodDealNoticeRun<Observation> {
    observation: Observation;
    analyzed: number;
    cached: number;
    diagnostics: string[];
}

/**
 * Reads the conditions of each uploaded brand notice. A notice already read (same text) reuses
 * that reading, so the model runs only when a notice changes. Without a provider, or when a call
 * fails, the brand keeps no notice conditions and the next upload tries again.
 *
 * @param history Raw contents of earlier GoodDeal documents, newest first.
 */
export async function withGoodDealNoticeAnalysis<
    Item extends { brand: string; notices?: string[]; noticeAnalysis?: GoodDealNoticeAnalysis },
    Observation extends { items: Item[] },
>(
    observation: Observation,
    options: { history: string[]; provider?: GoodDealNoticeProvider; maxCalls: number },
): Promise<GoodDealNoticeRun<Observation>> {
    const known = storedAnalyses(options.history);
    // Brands sharing one notice text (SPC vouchers, for example) share one call.
    const pending = new Map<string, Promise<GoodDealNoticeAnalysis | undefined>>();
    const diagnostics: string[] = [];
    let calls = 0;
    let analyzed = 0;
    let cached = 0;
    const items = await Promise.all(observation.items.map(async item => {
        if (!item.notices) return item;
        const hash = goodDealNoticeHash(item.notices);
        const reused = known.get(hash);
        if (reused) {
            cached += 1;
            return { ...item, noticeAnalysis: reused };
        }
        const shared = pending.get(hash);
        if (shared) {
            const analysis = await shared;
            return analysis ? { ...item, noticeAnalysis: analysis } : item;
        }
        if (!options.provider) {
            diagnostics.push('OPENAI_API_KEY가 없어 굿딜 유의사항을 해석하지 못했습니다.');
            return item;
        }
        if (calls >= options.maxCalls) {
            diagnostics.push(`굿딜 유의사항 AI 호출 상한 ${options.maxCalls}건에 도달했습니다.`);
            return item;
        }
        calls += 1;
        const provider = options.provider;
        const notices = item.notices;
        const call = (async () => {
            try {
                const value = await provider.extract({ brand: item.brand, notices });
                const analysis = validateGoodDealNoticeOutput(value, notices, provider);
                analyzed += 1;
                return analysis;
            } catch (error) {
                const message = error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 200) : '알 수 없는 오류';
                diagnostics.push(`${item.brand} 유의사항 해석 실패: ${message}`);
                return undefined;
            }
        })();
        pending.set(hash, call);
        const analysis = await call;
        return analysis ? { ...item, noticeAnalysis: analysis } : item;
    }));
    return { observation: { ...observation, items }, analyzed, cached, diagnostics: [...new Set(diagnostics)] };
}
