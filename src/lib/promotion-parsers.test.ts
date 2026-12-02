import { describe, expect, it } from 'vitest';
import {
    parseLguplusBenefits,
    parseLguplusVipKokBenefits,
    parseNaverPayPromotions,
    parseParisMembershipHtml,
    parsePromotionWeekdays,
    parseSktMembershipHtml,
    parseTousLesJoursHtml,
    resolveOfficialBrand,
} from './promotion-parsers';
import {
    applyPromotionSemanticAnalysis,
    classifyPromotionWithRules,
} from './promotion-semantic-classifier';
import { INITIAL_BRANDS } from '@/utils/seedData';

describe('promotion source parsers', () => {
    it.each([
        ['롯데면세점', '', 'shopping'],
        ['롯데하이마트', '', 'shopping'],
        ['전자랜드', '문화/여가', 'shopping'],
        ['수원 아쿠아플라넷', '쇼핑', 'movie'],
        ['IPTV', '구독', 'subscription'],
        ['알 수 없는 상호', '', 'etc'],
    ])('infers the category of a discovered brand %s from its name before the source hint', (
        name,
        hint,
        categoryId,
    ) => {
        expect(resolveOfficialBrand(name, hint)?.discoveredBrand?.categoryId).toBe(categoryId);
    });

    it('resolves every seeded brand name to the seeded brand instead of a discovered copy', () => {
        INITIAL_BRANDS.forEach(brand => {
            expect(resolveOfficialBrand(brand.name), brand.name).toEqual({ id: brand.id });
        });
        expect(resolveOfficialBrand('트레이더스')).toEqual({ id: 'emart_traders' });
    });

    it('splits an SKT brand into tier-specific structured discounts', () => {
        const html = `
            <a class="benefit-box" data-id="146">
                <span class="brand">CU</span>
                <div class="bnf-info">
                    <dl>
                        <dt>할인형</dt>
                        <dd>
                            <div class="info">
                                <span><i class="badge-circle vip"></i><i class="badge-circle gold"></i></span>
                                1천 원당 100원 할인
                            </div>
                            <div class="info">
                                <span><i class="badge-circle silver"></i></span>
                                1천 원당 50원 할인
                            </div>
                        </dd>
                    </dl>
                    <dl><dt>적립형</dt><dd><div class="info">1천 원당 100P 적립</div></dd></dl>
                </div>
            </a>
        `;

        const offers = parseSktMembershipHtml(html, 'https://example.com/skt', {
            '146': '<li>할인/적립 횟수 : 1일 1회</li>',
        });

        expect(offers).toHaveLength(3);
        expect(offers.map(item => item.offer.action.value)).toEqual([10, 5, 10]);
        expect(offers[0].offer.brandIds).toEqual(['cu']);
        expect(offers[0].offer.condition.telecomTiers).toEqual(['VIP', 'GOLD']);
        expect(offers.every(item => item.offer.limitConfig.dailyCount === 1)).toBe(true);
        expect(offers.every(item => item.evidence.includes('할인/적립 횟수 : 1일 1회')))
            .toBe(true);
        expect(offers.map(item => item.offer.condition.telecomModes)).toEqual([
            ['DISCOUNT'],
            ['DISCOUNT'],
            ['POINTS'],
        ]);
        expect(offers[2].offer.action.type).toBe('POINTS');
        expect(offers.every(item => item.autoPublish === true)).toBe(true);
    });

    it('does not mistake coupon download instructions for the purchase channel', () => {
        const html = `
            <a class="benefit-box" data-id="146">
                <span class="brand">CU</span>
                <dl><dt>할인형</dt><dd><div class="info">
                    <i class="badge-circle vip"></i>10% 할인
                </div></dd></dl>
            </a>
        `;
        const [offer] = parseSktMembershipHtml(html, 'https://example.com/list.do', {
            '146': '<li>T 멤버십 앱에서 쿠폰 다운로드 후 혜택을 이용하실 수 있습니다.</li>',
        });

        expect(offer.offer.channels).toEqual([]);
        expect(offer.expectedFields).not.toEqual(expect.arrayContaining([
            expect.objectContaining({ path: 'channels' }),
        ]));
    });

    it('uses employee barcode presentation as explicit offline evidence', () => {
        const html = `
            <a class="benefit-box" data-id="146">
                <span class="brand">CU</span>
                <dl><dt>할인형</dt><dd><div class="info">
                    <i class="badge-circle vip"></i>10% 할인
                </div></dd></dl>
            </a>
        `;
        const detail = '<li>직원에게 T 멤버십 App 내 일회용 바코드를 제시해야 합니다.</li>';
        const [offer] = parseSktMembershipHtml(html, 'https://example.com/list.do', {
            '146': detail,
        });

        expect(offer.offer.channels).toEqual(['OFFLINE']);
        expect(offer.fieldEvidence?.channels).toEqual([
            '직원에게 T 멤버십 App 내 일회용 바코드를 제시해야 합니다.',
        ]);
    });

    it('parses SKT daily benefit caps and maximum monthly uses without review', () => {
        const html = `
            <a class="benefit-box">
                <span class="brand">아웃백 스테이크하우스</span>
                <dl>
                    <dt>할인형</dt>
                    <dd>
                        <div class="info">
                            <i class="badge-circle vip"></i><i class="badge-circle gold"></i>
                            15% 할인 (1일 1회, 일 최대 20,000원 / 월 최대 4회 이용 가능)
                        </div>
                        <div class="info">
                            <i class="badge-circle silver"></i>
                            5% 할인 (1일 1회, 일 최대 10,000원 / 월 최대 4회 이용 가능)
                        </div>
                    </dd>
                </dl>
            </a>
        `;

        const offers = parseSktMembershipHtml(html, 'https://example.com/skt');

        expect(offers).toHaveLength(2);
        expect(offers.map(item => item.offer.action.maxBenefit)).toEqual([20_000, 10_000]);
        expect(offers.map(item => item.offer.limitConfig)).toEqual([
            {
                dailyCount: 1,
                dailyAmount: 20_000,
                monthlyCount: 4,
                sharedFields: ['dailyCount', 'dailyAmount', 'monthlyCount'],
            },
            {
                dailyCount: 1,
                dailyAmount: 10_000,
                monthlyCount: 4,
                sharedFields: ['dailyCount', 'dailyAmount', 'monthlyCount'],
            },
        ]);
        expect(offers.every(item => item.autoPublish === true)).toBe(true);
    });

    it('keeps SKT product conditions out of the confirmed total and notes excluded stores', () => {
        const html = `
            <a class="benefit-box" data-id="771">
                <span class="brand">공차</span>
                <dl><dt>할인형</dt><dd><div class="info">
                    <i class="badge-circle vip"></i><i class="badge-circle gold"></i>
                    <i class="badge-circle silver"></i>10% 할인
                </div></dd></dl>
                <dl><dt>적립형</dt><dd><div class="info">
                    <i class="badge-circle vip"></i><i class="badge-circle gold"></i>
                    <i class="badge-circle silver"></i>10% 적립
                </div></dd></dl>
            </a>
        `;
        const detail = `
            <h2>혜택</h2><h2>유의사항</h2><ul>
                <li>횟수 제한 : 1일 1회 할인 또는 적립</li>
                <li>최대 할인 금액 : 일 최대 20,000원</li>
                <li>최대 적립 금액 : 일 최대 20,000P</li>
                <li>제조음료에 한함</li>
                <li>제외 매장 : 공항, 휴게소 외 일부 매장 사용 불가</li>
            </ul>
        `;

        const offers = parseSktMembershipHtml(html, 'https://example.com/list.do', {
            '771': detail,
        });

        expect(offers).toHaveLength(2);
        expect(offers.every(item => (
            item.autoPublish === true &&
            item.offer.certainty === 'CONDITIONAL' &&
            item.offer.condition.applicabilityScope === 'PRODUCT_SET' &&
            item.offer.condition.calculationMode === 'CONDITIONAL' &&
            item.offer.limitConfig.dailyCount === 1 &&
            item.offer.limitConfig.dailyAmount === 20_000
        ))).toBe(true);
        expect(offers[0].offer.condition.requiredInputs).toEqual(['ELIGIBLE_ITEM_AMOUNT']);
        expect(offers[0].offer.condition.requiredNote).toBe(
            '혜택 대상 상품 금액을 확인해야 합니다. 제외 매장 : 공항, 휴게소 외 일부 매장 사용 불가'
        );
        expect(offers.every(item => item.requiredEvidenceSourceUrl === (
            'https://example.com/detail.do?brandId=771'
        ))).toBe(true);
    });

    it('counts SKT store-wide benefits that only list excluded items and stores, with a note', () => {
        const html = `
            <a class="benefit-box" data-id="146">
                <span class="brand">CU</span>
                <dl><dt>할인형</dt><dd><div class="info">
                    <i class="badge-circle vip"></i><i class="badge-circle gold"></i>1천 원당 100원 할인
                </div></dd></dl>
            </a>
        `;
        const detail = `
            <h2>혜택</h2><h2>유의사항</h2><ul>
                <li>할인/적립 횟수 : 1일 1회</li>
                <li>일 최대 할인 가능 : VIP/GOLD 20,000원, SILVER 10,000원</li>
                <li>1천 원 이상 금액 결제 시 혜택 적용</li>
                <li>- 할인/적립/사용 제외 상품 : 행사 상품(1+1, 2+1 등), 담배, 주류, 종량제 봉투 등</li>
                <li>- 할인/적립/사용 제외 서비스 : 매장 서비스 전체 (택배, 복권, 인쇄·복사) 등</li>
                <li>일부 특수 매장(휴게소, 리조트, 공항 등)에서는 할인/적립/사용 불가합니다.</li>
            </ul>
        `;

        const [cu] = parseSktMembershipHtml(html, 'https://example.com/list.do', { '146': detail });

        expect(cu.offer.certainty).toBe('CONFIRMED');
        expect(cu.offer.condition).toMatchObject({
            applicabilityScope: 'STORE_WIDE',
            calculationMode: 'CALCULABLE',
        });
        expect(cu.offer.condition.requiredInputs ?? []).toEqual([]);
        expect(cu.offer.condition.itemSpecific).toBeFalsy();
        expect(cu.offer.condition.requiredNote).toBe(
            '할인/적립/사용 제외 상품 : 행사 상품(1+1, 2+1 등), 담배, 주류, 종량제 봉투 등 ' +
            '할인/적립/사용 제외 서비스 : 매장 서비스 전체 (택배, 복권, 인쇄·복사) 등 ' +
            '일부 특수 매장(휴게소, 리조트, 공항 등)에서는 할인/적립/사용 불가합니다.'
        );
        expect(cu.offer.limitConfig.dailyCount).toBe(1);
        expect(cu.autoPublish).toBe(true);
    });

    it('reads "사용하실 수 없습니다" store exclusions as a note, not a store check', () => {
        const [seven] = parseSktMembershipHtml(`
            <a class="benefit-box" data-id="147">
                <span class="brand">세븐일레븐</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>1천 원당 100원 할인</div></dd></dl>
            </a>
        `, 'https://example.com/list.do', {
            '147': `<ul>
                <li>- 할인/적립/사용 제외 상품 : 행사 상품(1+1, 2+1, 증정, 할인), 담배, 주류 등</li>
                <li>일부 특수 매장(휴게소, 리조트, 공항 등)에서는 할인 및 적립을 하거나 사용하실 수 없습니다.</li>
            </ul>`,
        });

        expect(seven.offer.condition).toMatchObject({
            applicabilityScope: 'STORE_WIDE',
            calculationMode: 'CALCULABLE',
        });
        expect(seven.offer.condition.requiredInputs ?? []).toEqual([]);
        expect(seven.offer.condition.requiredNote).toContain('사용하실 수 없습니다.');
    });

    it('counts Paris Baguette at the mobile card rate and notes the plastic card rate', () => {
        const html = `
            <a class="benefit-box" data-id="300">
                <span class="brand">파리바게뜨</span>
                <dl><dt>할인형</dt><dd>
                    <div class="info"><i class="badge-circle vip"></i><i class="badge-circle gold"></i>천원당 100원 할인(모바일카드) / 천원당 50원 할인(플라스틱카드)</div>
                    <div class="info"><i class="badge-circle silver"></i>천원당 50원 할인 (모바일카드/플라스틱카드)</div>
                </dd></dl>
            </a>
        `;
        const detail = `<ul>
            <li>할인 또는 적립 혜택을 받기 위해서는 반드시 직원에게 T 멤버십 App 내 일회용 바코드 또는 플라스틱 카드를 제시해야 합니다.</li>
            <li>횟수 제한 : 1일 1회 결제금액 1천 원 이상 시 할인 또는 적립 가능</li>
            <li>최대 할인 가능 : 플라스틱 카드 이용 시 일 최대 10,000원 할인</li>
            <li>최대 할인 가능 : 모바일 카드 이용 시 일 최대 VIP/GOLD 20,000원, SILVER 10,000원 할인</li>
            <li>제외 매장 : 일부 점포(휴게소, 역사, 인샵, 특수매장 등) 제외 됩니다.</li>
        </ul>`;

        const [vipGold, silver] = parseSktMembershipHtml(html, 'https://example.com/list.do', { '300': detail });

        expect(vipGold.offer.action).toMatchObject({ type: 'PERCENT', value: 10, maxBenefit: 20_000 });
        expect(vipGold.offer.action.valueSemantics).not.toBe('UP_TO');
        expect(vipGold.offer.condition).toMatchObject({ applicabilityScope: 'STORE_WIDE', calculationMode: 'CALCULABLE' });
        expect(vipGold.offer.condition.requiredInputs ?? []).toEqual([]);
        expect(vipGold.offer.limitConfig).toMatchObject({ dailyCount: 1, dailyAmount: 20_000 });
        expect(vipGold.offer.condition.requiredNote).toContain('T 멤버십 앱 바코드(모바일카드) 기준');
        expect(vipGold.offer.condition.requiredNote).toContain('천원당 50원 할인(플라스틱카드)');
        expect(vipGold.offer.condition.requiredNote).toContain('일부 점포(휴게소, 역사, 인샵, 특수매장 등) 제외');

        const [parisCroissant] = parseSktMembershipHtml(html, 'https://example.com/list.do', {
            '300': detail
                .replace('플라스틱 카드 이용 시 일 최대', '플라스틱 카드 이용 시')
                .replace('모바일 카드 이용 시 일 최대', '모바일 카드 이용 시'),
        });
        expect(parisCroissant.offer.action.maxBenefit).toBe(20_000);
        expect(silver.offer.action).toMatchObject({ type: 'PERCENT', value: 5, maxBenefit: 10_000 });
        expect(silver.offer.condition).toMatchObject({ calculationMode: 'CALCULABLE' });
        expect(silver.offer.condition.requiredInputs ?? []).toEqual([]);
        expect(silver.offer.condition.requiredNote ?? '').not.toContain('플라스틱카드는');
    });

    it('reads SKT voucher, car service, after-discount reward and coupon cap wording', () => {
        const box = (id: string, brand: string, discount: string, points: string) => `
            <a class="benefit-box" data-id="${id}">
                <span class="brand">${brand}</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>${discount}</div></dd></dl>
                <dl><dt>적립형</dt><dd><div class="info"><i class="badge-circle vip"></i>${points}</div></dd></dl>
            </a>`;
        const html = [
            box('401', '북앤라이프', '5% 할인(5만 원권/3만 원권)', '5% 할인(5만 원권/3만 원권)'),
            box('402', '스피드메이트', '국산차 엔진오일 2만 원 할인 / 공임, 부가상품 10% 할인', '국산차 엔진오일 2만 원 할인'),
            box('403', '빌리카', '제주: 주중/주말 최대 60% 할인', '제주 할인 혜택 적용 후 차량 대여 요금의 5% 적립'),
            box('404', '광동상회', '10% 할인', '10% 할인'),
            box('405', '후디스몰', '일반 상품 3만 원 이상 구매 시 25% 할인', '일반 상품 3만 원 이상 구매 시 25% 할인'),
        ].join('');
        const offers = parseSktMembershipHtml(html, 'https://example.com/list.do', {
            '401': '<ul><li>전 등급 1일 1회, 최대 4장 구매 가능</li></ul>',
            '402': `<ul>
                <li>최대 할인 금액 : 혜택당 연 1회, 1회 이용 시 최대 20,000원 할인</li>
                <li>최대 적립 금액 : 혜택당 연 1회, 1회 이용 시 최대 20,000P 적립</li>
                <li>수입차 및 1.3톤 초과차량은 혜택 대상에서 제외됩니다.</li>
            </ul>`,
            '403': '<ul><li>할인/적립 횟수: 1일 1회</li><li>최대 적립 금액: 하루 최대 25,000P</li></ul>',
            '404': '<ul><li>이 쿠폰으로 최소 구매 금액 제한 없이 최대 3,000원까지 할인 혜택을 받으실 수 있습니다.</li></ul>',
            '405': '<ul><li>이 쿠폰 사용 시 최대 50,000원 할인받으실 수 있습니다.</li></ul>',
        });
        const find = (brand: string, mode: string) => offers.find(item => (
            item.offer.title.startsWith(brand) && item.offer.condition.telecomModes?.includes(mode as never)
        ))!.offer;

        const voucher = find('북앤라이프', 'DISCOUNT');
        expect(voucher.condition.applicabilityScope).toBe('PRODUCT_SET');
        expect(voucher.condition.eligibleItemSummary).toContain('5만 원권/3만 원권');
        expect(voucher.action.maxBenefit).toBe(10_000);

        const oilAndLabor = find('스피드메이트', 'DISCOUNT');
        expect(oilAndLabor.condition.calculationMode).toBe('INFORMATION_ONLY');
        const oil = find('스피드메이트', 'POINTS');
        expect(oil.condition.applicabilityScope).toBe('PRODUCT_SET');
        expect(oil.condition.calculationMode).toBe('CONDITIONAL');
        expect(oil.condition.requiredNote).toContain('수입차 및 1.3톤 초과차량');

        const rental = find('빌리카', 'POINTS');
        expect(rental.layer).toBe('POST_REWARD');
        expect(rental.action).toMatchObject({ type: 'POINTS', value: 5 });

        expect(find('광동상회', 'DISCOUNT').action.maxBenefit).toBe(3_000);
        expect(find('광동상회', 'POINTS').action.maxBenefit).toBe(3_000);
        expect(find('후디스몰', 'DISCOUNT').action.maxBenefit).toBe(50_000);
    });

    it('keeps SKT benefits on named items item-specific even when they also list exclusions', () => {
        const html = `
            <a class="benefit-box" data-id="20">
                <span class="brand">드롭탑</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>10% 할인</div></dd></dl>
            </a>
            <a class="benefit-box" data-id="21">
                <span class="brand">GS25</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>매주 화요일, 프레시 푸드 1천 원당 200원 할인</div></dd></dl>
            </a>
        `;
        const offers = parseSktMembershipHtml(html, 'https://example.com/list.do', {
            '20': '<ul><li>제조 음료 한정 (병/ 캔/ MD상품/ 아이스탑/ 베이커리 제외)</li></ul>',
            '21': '<ul><li>* 할인 제외 상품: 행사 상품(1+1, 2+1, 증정, 할인)</li></ul>',
        });

        expect(offers.map(item => item.offer.condition.applicabilityScope))
            .toEqual(['PRODUCT_SET', 'PRODUCT_SET']);

        const [btv] = parseSktMembershipHtml(`
            <a class="benefit-box" data-id="22">
                <span class="brand">SK브로드밴드 B tv</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>20% 할인</div></dd></dl>
            </a>
        `, 'https://example.com/list.do', {
            '22': '<ul><li>VOD 상품에 한해 T 플러스포인트 사용 가능(100%, 1P 단위)</li>' +
                '<li>할인형 고객님의 경우, VOD 상품에 한해 포인트를 사용하실 수 있으며 월정액 상품은 포인트를 사용하실 수 없습니다.</li></ul>',
        });
        expect(btv.offer.condition.applicabilityScope).toBe('STORE_WIDE');
    });

    it('keeps an SKT weekday-only item benefit on its weekday and says so in the title', () => {
        const [offer] = parseSktMembershipHtml(`
            <a class="benefit-box" data-id="21">
                <span class="brand">GS25</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i><i class="badge-circle gold"></i><i class="badge-circle silver"></i>매주 화요일, 프레시 푸드 1천 원당 200원 할인</div></dd></dl>
            </a>
        `, 'https://example.com/list.do', {
            '21': '<ul><li>* 할인 제외 상품: 행사 상품(1+1, 2+1, 증정, 할인)</li></ul>',
        });

        expect(offer.offer.condition.daysOfWeek).toEqual(['TUE']);
        expect(offer.offer.title).toBe('GS25 VIP/GOLD/SILVER 화요일 대상 상품 20% 할인');
        expect(offer.fieldEvidence?.['condition.daysOfWeek']?.[0]).toContain('매주 화요일');
    });

    it.each([
        ['매주 화요일, 프레시 푸드 할인', ['TUE']],
        ['매주 화·목요일 10% 할인', ['TUE', 'THU']],
        ['매주 수, 일요일 할인', ['WED', 'SUN']],
        ['매주 월~금요일 점심 할인', ['MON', 'TUE', 'WED', 'THU', 'FRI']],
        ['매주 주말 할인', ['SAT', 'SUN']],
        ['11/4(화) 하루 할인', []],
        ['매주 1회 할인', []],
        ['일 최대 1회, 화요일 제외', []],
    ])('reads the recurring weekdays in %s', (text, days) => {
        expect(parsePromotionWeekdays(text)).toEqual(days);
    });

    it('still asks to confirm SKT benefits limited to some stores', () => {
        const html = `
            <a class="benefit-box" data-id="9">
                <span class="brand">공차</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>10% 할인</div></dd></dl>
            </a>
        `;
        const detail = `
            <h2>혜택</h2><h2>유의사항</h2><ul>
                <li>일부 매장에서만 이용 가능</li>
            </ul>
        `;

        const [offer] = parseSktMembershipHtml(html, 'https://example.com/list.do', { '9': detail });

        expect(offer.offer.condition.requiredInputs).toEqual(['STORE_ELIGIBILITY']);
        expect(offer.offer.condition.calculationMode).toBe('CONDITIONAL');
    });

    it('keeps mixed and maximum-only SKT headlines informational for every mode', () => {
        const html = `
            <a class="benefit-box" data-id="1">
                <span class="brand">이마트</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>짝수월 7%, 홀수월 3% 할인</div></dd></dl>
                <dl><dt>적립형</dt><dd><div class="info"><i class="badge-circle vip"></i>짝수월 7%, 홀수월 3% 적립</div></dd></dl>
            </a>
            <a class="benefit-box" data-id="2">
                <span class="brand">CGV</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>무료 관람 연 3회, 관람 1+1 연 9회, 최대 4,000원 할인</div></dd></dl>
                <dl><dt>적립형</dt><dd><div class="info"><i class="badge-circle vip"></i>무료 관람 연 3회, 관람 1+1 연 9회, 최대 4,000원 할인</div></dd></dl>
            </a>
            <a class="benefit-box" data-id="3">
                <span class="brand">11번가</span>
                <dl><dt>할인형</dt><dd><div class="info"><i class="badge-circle vip"></i>상시 최대 11% 할인</div></dd></dl>
                <dl><dt>적립형</dt><dd><div class="info"><i class="badge-circle vip"></i>상시 최대 11% 적립</div></dd></dl>
            </a>
        `;

        const offers = parseSktMembershipHtml(html, 'https://example.com/list.do');

        expect(offers).toHaveLength(6);
        expect(offers.every(item => (
            item.autoPublish === false &&
            item.offer.condition.calculationMode === 'INFORMATION_ONLY' &&
            item.offer.action.valueSemantics === 'UP_TO'
        ))).toBe(true);
        expect(new Set(offers.map(item => item.offer.condition.telecomModes?.[0])))
            .toEqual(new Set(['DISCOUNT', 'POINTS']));
    });

    it('parses the Paris Baguette KT membership limits', () => {
        const html = `
            <h1>KT 멤버십</h1>
            <h2>VVIP / VIP / GOLD</h2><h3>1,000원당 100원 할인</h3>
            <h2>SILVER / WHITE 일반</h2><h3>1,000원당 50원 할인</h3>
            <p>1일1회 제한, 이용금액 최대 20만원</p>
        `;

        const offers = parseParisMembershipHtml(html, 'kt', 'https://example.com/paris-kt');

        expect(offers).toHaveLength(2);
        expect(offers[0].offer.action).toMatchObject({
            type: 'PERCENT',
            value: 10,
            maxBenefit: 20_000,
        });
        expect(offers[1].offer.condition.telecomTiers).toEqual(['SILVER', 'WHITE', '일반']);
    });

    it('follows the Paris Baguette KT tier groups when they move', () => {
        // The page as of 2026-12-02: GOLD moved down to the 5% group.
        const html = `
            <h1>KT 멤버십</h1>
            <h2>VVIP / VIP</h2><h3>1,000원당 100원 할인</h3>
            <h2>GOLD / SILVER / WHITE / 일반</h2><h3>1,000원당 50원 할인</h3>
            <p>포인트 차감 사용</p><p>1일1회 제한, 이용금액 최대 20만원 내에서 혜택 제공됩니다.</p>
        `;
        const offers = parseParisMembershipHtml(html, 'kt', 'https://example.com/paris-kt');

        expect(offers.map(item => [item.offer.condition.telecomTiers, item.offer.action.value])).toEqual([
            [['VVIP', 'VIP'], 10],
            [['GOLD', 'SILVER', 'WHITE', '일반'], 5],
        ]);
        expect(offers[1].offer.action.maxBenefit).toBe(10_000);
    });

    it('reads nothing from a Paris Baguette KT page that names a tier twice', () => {
        const html = `
            <h2>VVIP / VIP / GOLD</h2><h3>1,000원당 100원 할인</h3>
            <h2>GOLD / SILVER / WHITE / 일반</h2><h3>1,000원당 50원 할인</h3>
        `;
        expect(parseParisMembershipHtml(html, 'kt', 'https://example.com/paris-kt')).toEqual([]);
    });

    it('parses all telecom providers from the Tous Les Jours page', () => {
        const html = `
            <span class="card_name">T 멤버십</span>
            <span class="card_txt">(할인형) VIP/골드 1,000원당 150원 할인<br />실버 1,000원당 50원</span>
            <div class="card_info2">- 1일 1회 사용 가능</div>
            <span class="card_name">KT멤버십</span>
            <span class="card_txt">VIP/골드: 구매금액 1,000원당 150원 할인<br />실버/화이트/일반: 구매금액 1,000원당 100원 할인</span>
            <div class="card_info">- 1일 1회 사용가능</div>
            <span class="card_name">LG U+ 멤버십</span>
            <span class="card_txt">VVIP 1,000원당 150원 할인<br />VIP 1,000원당 100원 할인<br />우수 1,000원당 50원 할인</span>
            <div class="card_info2">- 1일 1회 사용가능</div>
            <!--
                <span class="card_name">KT멤버십</span>
                <span class="card_txt">구매금액 1,000원당 300원 할인</span>
                <div class="card_info">2018년 종료 혜택</div>
            -->
        `;

        const offers = parseTousLesJoursHtml(html, 'https://example.com/tlj');

        expect(offers).toHaveLength(7);
        expect(new Set(offers.map(item => item.offer.providerId)))
            .toEqual(new Set(['skt', 'kt', 'lguplus']));
        expect(offers.every(item => item.offer.brandIds[0] === 'tous_les_jours')).toBe(true);
        expect(offers.every(item => !item.offer.description.includes('2018'))).toBe(true);
        expect(offers.every(item => item.offer.title.length < 80)).toBe(true);
    });

    it('reads a U+ coupon cap written as "최대 3천원까지 할인"', () => {
        const [coupon] = parseLguplusBenefits([{
            urcMbspJncoNo: 900,
            urcMbspJncoNm: '광동상회',
            jncoBnftThumCntn: 'VVIP/VIP/우수 : 10% 할인',
            jncoBnftDetlCntn: '월 1회',
            urcBnftTadvMthdCntn: '- 본 쿠폰은 최소 구매 금액 제한 없이 최대 3천원까지 할인 혜택 적용 가능합니다.(단, 삼다수 제품 제외)',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus');

        expect(coupon.offer.action.maxBenefit).toBe(3_000);
    });

    it('reads U+ amounts that mix 천 and 백, so the 우수 tier is not dropped', () => {
        // 2026-12-02 공식 응답 문구 그대로다.
        const offers = parseLguplusBenefits([{
            urcMbspJncoNo: 901,
            urcMbspJncoNm: 'DBR동아비즈니스리뷰',
            jncoBnftThumCntn: 'VVIP/VIP : 월 구독 상품 5천원 할인<BR/>우수 : 월 구독 상품 2천5백원 금액 할인',
            jncoBnftDetlCntn: '월 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }, {
            urcMbspJncoNo: 902,
            urcMbspJncoNm: '트래블버킷(국내선)',
            jncoBnftThumCntn: 'VVIP/VIP : 1천원 할인<BR/>우수 : 5백원 할인',
            jncoBnftDetlCntn: '',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }, {
            urcMbspJncoNo: 903,
            urcMbspJncoNm: '요기요',
            jncoBnftThumCntn: '5% 할인 쿠폰(최대 1천5백원 할인)',
            jncoBnftDetlCntn: '',
            jncoTadvGrdDetlDscr: 'VVIP/VIP',
        }], 'https://example.com/uplus');

        expect(offers.map(item => [
            item.offer.condition.telecomTiers,
            item.offer.action.type,
            item.offer.action.value,
            item.offer.action.maxBenefit,
        ])).toEqual([
            [['VVIP', 'VIP'], 'FLAT', 5_000, undefined],
            [['우수'], 'FLAT', 2_500, undefined],
            [['VVIP', 'VIP'], 'FLAT', 1_000, undefined],
            [['우수'], 'FLAT', 500, undefined],
            [['VVIP', 'VIP'], 'PERCENT', 5, 1_500],
        ]);
    });

    it('parses deterministic U+ API rows and keeps maximum values informational', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNo: 265,
            urcMbspJncoNm: 'GS25',
            jncoBnftThumCntn: 'VVIP/VIP : 1천원당 100원 할인<BR/>우수 : 1천원당 50원 할인',
            jncoBnftDetlCntn: '일 1회',
            urcBnftTadvMthdCntn: '일부 행사상품 제외',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }, {
            urcMbspJncoNo: 6,
            urcMbspJncoNm: 'CGV',
            jncoBnftThumCntn: '2D영화 최대 5천원 할인',
            jncoBnftDetlCntn: '월 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus');

        expect(offers).toHaveLength(3);
        expect(offers.slice(0, 2).every(item => item.autoPublish)).toBe(true);
        expect(offers[2].autoPublish).toBe(true);
        expect(offers[2].offer.action.valueSemantics).toBe('UP_TO');
    });

    it('shares one monthly VIP콕 pick across brands and asks the member to confirm it', () => {
        const offers = parseLguplusVipKokBenefits([{
            urcMbspJncoNo: 501,
            urcMbspJncoNm: '롯데월드 어드벤처',
            jncoBnftThumCntn: '종합이용권(1 Day/AFTER 4) 42% 할인 (동반 1인 30% 할인)',
            jncoBnftDetlCntn: 'VIP콕 통합 월 1회',
            urcBnftTadvMthdCntn: '① U+one 앱 > VIP콕 혜택 > 롯데월드 어드벤처 > 멤버십 바코드 보기 ② 결제 시 직원에게 [멤버십 바코드] 제시',
            jncoTadvGrdDetlDscr: 'VVIP/VIP',
            urcMbspCatgNm: 'VIP콕',
        }, {
            urcMbspJncoNo: 502,
            urcMbspJncoNm: '쉐이크쉑',
            jncoBnftThumCntn: '5천원 할인(2만원 이상 구매 시)',
            jncoBnftDetlCntn: 'VIP콕 통합 월 1회',
            urcBnftTadvMthdCntn: '① U+one 앱 > VIP콕 혜택 > 쉐이크쉑 > 혜택보기 > 쿠폰받기 ② 결제 시 직원에게 쿠폰 제시',
            jncoTadvGrdDetlDscr: 'VVIP/VIP',
            urcMbspCatgNm: 'VIP콕',
        }], 'https://example.com/uplus');

        expect(offers.length).toBeGreaterThanOrEqual(2);
        offers.forEach(item => {
            expect(item.sourceKey.startsWith('vipkok:')).toBe(true);
            expect(item.offer.usageGroupId).toBe('telecom:lguplus:vipkok');
            expect(item.offer.limitConfig).toMatchObject({ monthlyCount: 1, sharedFields: ['monthlyCount'] });
            expect(item.offer.condition).toMatchObject({
                manualCheckRequired: true,
                confirmationRequired: true,
                telecomTiers: expect.arrayContaining(['VIP', 'VVIP']),
            });
            expect(item.offer.certainty).toBe('CONDITIONAL');
            expect(item.offer.title.startsWith('VIP콕 ')).toBe(true);
        });
        expect(offers.find(item => item.offer.title.includes('쉐이크쉑'))?.offer.condition.requiredNote)
            .toContain('U+one 앱 > VIP콕 혜택에서 쉐이크쉑을 골라');
        expect(offers.find(item => item.offer.title.includes('어드벤처'))?.offer.condition.requiredNote)
            .toContain('롯데월드 어드벤처를 골라');
    });

    it('parses combined Korean amount units without dropping the ten-thousands digit', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNo: 9100,
            urcMbspJncoNm: '착한의사',
            jncoBnftThumCntn: '건강검진 서비스 1만5천원 할인',
            jncoBnftDetlCntn: '월 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus');

        expect(offers[0].offer.action.value).toBe(15_000);
    });

    it('splits same-line U+ tier rates and parses an exact maximum benefit cap', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNo: 9002,
            urcMbspJncoNm: '매드포갈릭',
            jncoBnftThumCntn: 'VVIP/VIP : 15% 할인 우수 : 5% 할인',
            jncoBnftDetlCntn: '일 1회',
        }, {
            urcMbspJncoNo: 9003,
            urcMbspJncoNm: '브레댄코',
            jncoBnftThumCntn: '10% 할인(최대 2만원 할인)',
            jncoBnftDetlCntn: '일 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus');

        expect(offers).toHaveLength(3);
        expect(offers.slice(0, 2).map(item => item.offer.action.value)).toEqual([15, 5]);
        expect(offers.slice(0, 2).map(item => item.offer.condition.telecomTiers))
            .toEqual([['VVIP', 'VIP'], ['우수']]);
        expect(offers[2].offer.action).toMatchObject({
            type: 'PERCENT',
            value: 10,
            maxBenefit: 20_000,
        });
        expect(offers.every(item => item.autoPublish)).toBe(true);
    });

    it('keeps concrete official partners even when they are not in the seed list', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNo: 9001,
            urcMbspJncoNm: '매드포갈릭',
            urcMbspCatgNm: '외식',
            jncoBnftThumCntn: '20% 할인',
            jncoBnftDetlCntn: '일 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP',
        }], 'https://example.com/uplus');

        expect(offers).toHaveLength(1);
        expect(offers[0].offer.brandIds[0]).toMatch(/^official_/);
        expect(offers[0].discoveredBrand).toMatchObject({
            name: '매드포갈릭',
            categoryId: 'food',
        });
    });

    it('splits deterministic U+ service variants into conditional product offers', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNm: '스피드메이트',
            jncoBnftThumCntn: '엔진오일 2만원 할인 외 정비 혜택 4종',
            jncoBnftDetlCntn: '3개월 1회',
            urcBnftTadvMthdCntn: [
                '①엔진오일 2만원 할인',
                '②에어컨필터 10% 할인',
                '③에어컨 가스 완충 10% 할인',
                '④부동액 10% 할인',
                '⑤공임 10% 할인',
            ].join('<br />'),
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }, {
            urcMbspJncoNm: '자란다',
            jncoBnftThumCntn: '돌봄, 배움 1회 방문 서비스 할인<br/>(신규회원 5천원, 기존회원 2천원 할인)',
            jncoBnftDetlCntn: '월 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }, {
            urcMbspJncoNm: '아이콘골프',
            jncoBnftThumCntn: '골프백 배송 편도 2천원 / 왕복 1천원 할인',
            jncoBnftDetlCntn: '월 1회',
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus');

        const speedmate = offers.filter(item => item.offer.title.startsWith('스피드메이트'));
        const jaranda = offers.filter(item => item.offer.title.startsWith('자란다'));
        const iconGolf = offers.filter(item => item.offer.title.startsWith('아이콘골프'));

        expect(speedmate).toHaveLength(5);
        expect(speedmate.map(item => item.offer.action.value)).toEqual([20_000, 10, 10, 10, 10]);
        expect(jaranda.map(item => item.offer.action.value)).toEqual([2_000, 5_000]);
        expect(iconGolf.map(item => item.offer.action.value)).toEqual([1_000, 2_000]);
        expect(offers.every(item => item.autoPublish)).toBe(true);
        expect(offers.every(item => item.semanticScopeLocked)).toBe(true);
        expect(offers.every(item => (
            item.offer.condition.applicabilityScope === 'PRODUCT_SET' &&
            item.offer.condition.calculationMode === 'CONDITIONAL' &&
            item.offer.condition.manualCheckRequired === false
        ))).toBe(true);
    });

    it('keeps the U+ headline benefit when only the usage steps are numbered', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNm: '도미노피자',
            urcMbspCatgNm: '푸드',
            jncoBnftThumCntn: 'VVIP/VIP : 20% 할인(최대 4만원 할인)<BR/> 우수 : 15% 할인(최대 3만원 할인)',
            jncoBnftDetlCntn: '일 1회',
            urcBnftTadvMthdCntn: [
                '①온라인 : 결제하기 단계에서 LG U+멤버십 할인 선택 후 카드번호 및 생년월일 입력',
                '②오프라인 : 결제 시 직원에게 [멤버십 바코드] 제시',
            ].join('<br />'),
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }, {
            urcMbspJncoNm: '그리팅',
            urcMbspCatgNm: '푸드',
            jncoBnftThumCntn: '1만원 할인(5만원 이상 구매 시)',
            jncoBnftDetlCntn: '월 1회',
            urcBnftTadvMthdCntn: [
                '- U+one 앱 내 쿠폰 다운로드',
                '①그리팅 앱/웹에서 로그인 &gt; 쿠폰 등록 &gt; 결제',
                '②그리팅 앱/웹에서 로그인 &gt; 마이페이지 &gt; 나의 쿠폰 &gt; 결제',
            ].join('<br />'),
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus');

        expect(offers.map(item => item.offer.action)).toEqual([
            expect.objectContaining({ type: 'PERCENT', value: 20, maxBenefit: 40_000 }),
            expect.objectContaining({ type: 'PERCENT', value: 15, maxBenefit: 30_000 }),
            expect.objectContaining({ type: 'FLAT', value: 10_000 }),
        ]);
        expect(offers[2].offer.condition.minSpend).toBe(50_000);
        expect(offers[0].offer.limitConfig).toEqual({ dailyCount: 1 });
    });

    it('keeps each numbered U+ benefit threshold on its split offer', () => {
        const offers = parseLguplusBenefits([{
            urcMbspJncoNm: '베베쿡',
            jncoBnftThumCntn: '할인 혜택 3종, VIP이상 5천원 할인',
            jncoBnftDetlCntn: '월 1회',
            urcBnftTadvMthdCntn: [
                '①5천원 할인(5만원 이상 구매 시)',
                '②유아식품 5천원 할인(4만원 이상 구매 시)',
                '③이유식/영양식 첫 주문 20% 할인',
            ].join('<br />'),
            jncoTadvGrdDetlDscr: 'VIP',
        }], 'https://example.com/uplus');

        expect(offers.map(item => item.offer.condition.minSpend)).toEqual([
            50_000,
            40_000,
            undefined,
        ]);
        expect(offers.every(item => item.autoPublish)).toBe(true);
    });

    it('keeps a multi-tier U+ numbered benefit informational instead of overcalculating it', () => {
        const parsed = parseLguplusBenefits([{
            urcMbspJncoNm: 'QED',
            jncoBnftThumCntn: '판교 백야드 숏게임 이용권 VIP이상 30%, 우수 20% 할인',
            jncoBnftDetlCntn: '월 1회',
            urcBnftTadvMthdCntn: [
                '①판교 백야드 숏게임 이용권 VIP이상 30%, 우수 20% 할인',
                '②QED골프아카데미 판교 5호점 3만원 할인',
            ].join('<br />'),
            jncoTadvGrdDetlDscr: 'VVIP/VIP/우수',
        }], 'https://example.com/uplus')[0];
        const classified = applyPromotionSemanticAnalysis(
            parsed,
            classifyPromotionWithRules(parsed),
        );

        expect(classified.autoPublish).toBe(true);
        expect(classified.offer.action).toMatchObject({
            type: 'PERCENT',
            value: 30,
            valueSemantics: 'UP_TO',
        });
        expect(classified.offer.condition).toMatchObject({
            applicabilityScope: 'PRODUCT_SET',
            calculationMode: 'INFORMATION_ONLY',
            headlineEligible: false,
        });
        expect(classified.warnings.join(' ')).toContain('복수 요율');
    });

    it('parses exact Npay rewards and marks maximum benefits as informational', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 1,
            promotionName: '투썸플레이스',
            promotionDescription: '포인트·머니 1.5만원 이상 결제 시',
            exposeTitle: '3천원 적립',
            promotionStartDateTime: Date.parse('2026-08-01T00:00:00+09:00'),
            promotionEndDateTime: Date.parse('2026-08-31T23:59:59+09:00'),
            detailUrl: 'https://pay.naver.com/benefit/payment/detail/1',
        }, {
            promotionSeq: 2,
            promotionName: '맥도날드',
            promotionDescription: '포인트·머니 1만원 이상 결제 시',
            exposeTitle: '최대 8천원 적립',
            detailUrl: 'https://pay.naver.com/benefit/payment/detail/2',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers).toHaveLength(2);
        expect(offers[0].autoPublish).toBe(true);
        expect(offers[0].offer.layer).toBe('POST_REWARD');
        expect(offers[0].offer.action).toEqual({ type: 'FLAT', value: 3_000 });
        expect(offers[0].offer.condition.minSpend).toBe(15_000);
        expect(offers[0].offer.compatibility.allowedFundingTypes).toEqual(['MONEY', 'POINTS']);
        expect(offers[1].autoPublish).toBe(true);
        expect(offers[1].offer.action.valueSemantics).toBe('UP_TO');
    });

    it('adds concrete Npay merchants but ignores generic campaign names', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 10,
            promotionName: '이니스프리',
            exposeTitle: '10% 적립',
            acmRate: 10,
        }, {
            promotionSeq: 11,
            promotionName: '카드 이벤트',
            exposeTitle: '3천원 할인',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers).toHaveLength(1);
        expect(offers[0].discoveredBrand).toMatchObject({
            name: '이니스프리',
            categoryId: 'life',
        });
    });

    it('reads a middle-dot card exclusion and "item 전 상품" as money-only and item-specific', () => {
        const [cu] = parseNaverPayPromotions([{
            promotionSeq: 24278798653445,
            promotionName: 'CU',
            promotionDescription: '도시락 전 상품 결제 시',
            exposeTitle: '40% 할인',
            acmRate: 40,
            cautionText: [
                '포켓CU 멤버십 QR 스캔 후 도시락 전 상품 구매 시 40% 할인',
                '기간 내 4회, 1회 4,000원 할인 한도',
                '카드·삼성페이 결제 시 혜택 적용 불가',
                'CU 오프라인 점포에서만 적용 가능',
            ].join('\n'),
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(cu.offer.compatibility.allowedFundingTypes).toEqual(['MONEY', 'POINTS']);
        const analysis = classifyPromotionWithRules(cu);
        expect(analysis.scope).toBe('PRODUCT_SET');
        expect(analysis.requiredInputs).toContain('ELIGIBLE_ITEM_AMOUNT');

        const [storeWide] = parseNaverPayPromotions([{
            promotionSeq: 2,
            promotionName: '올리브영',
            promotionDescription: '매장 전 상품 결제 시',
            exposeTitle: '5% 할인',
            acmRate: 5,
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');
        expect(classifyPromotionWithRules(storeWide).scope).not.toBe('PRODUCT_SET');
    });

    it('marks Npay offers that cannot stack with other discounts, and asks for a partner membership scan', () => {
        const [cu, jamba, vips] = parseNaverPayPromotions([{
            promotionSeq: 24278798653445,
            promotionName: 'CU',
            promotionDescription: '도시락 전 상품 결제 시',
            exposeTitle: '40% 할인',
            acmRate: 40,
            cautionText: [
                '포켓CU 멤버십 QR 스캔 후 도시락 전 상품 구매 시 40% 할인',
                '카드·삼성페이 결제 시 혜택 적용 불가',
                '제휴할인·쿠폰 등 타 혜택과 중복 적용 불가',
            ].join('\n'),
        }, {
            promotionSeq: 3,
            promotionName: '잠바주스',
            promotionDescription: 'Npay QR 1.2만원 이상 결제 시',
            exposeTitle: '50% 할인',
            acmRate: 50,
            cautionText: '타혜택과 중복적용 불가',
        }, {
            promotionSeq: 4,
            promotionName: 'VIPS',
            promotionDescription: '포인트·머니로 10만원 이상 전액 결제 시',
            exposeTitle: '5만원 적립',
            cautionText: '통신사 멤버십 혜택 중복 적용 가능\n통신사 혜택 적용 후, 포인트·머니 QR로 최종 결제 10만원 이상 시 혜택 적용',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(cu.offer.compatibility.exclusiveWithOtherProviders).toBe(true);
        expect(jamba.offer.compatibility.exclusiveWithOtherProviders).toBe(true);
        expect(vips.offer.compatibility.exclusiveWithOtherProviders).toBeFalsy();

        expect(cu.offer.condition).toMatchObject({
            calculationMode: 'CONDITIONAL',
            confirmationRequired: true,
            requiredNote: '포켓CU 멤버십 QR을 먼저 스캔해야 받을 수 있습니다.',
        });
        expect(cu.offer.condition.requiredInputs).toContain('TARGET_ELIGIBILITY');
        expect(vips.offer.condition.requiredNote ?? '').not.toContain('멤버십 QR');
    });

    it('separates Npay funding inclusion, exclusion, and actual enrollment actions', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 12,
            promotionName: '갤러리아 식품관',
            promotionDescription: '포인트·머니 2만원 이상 결제 시\n기간 내 1회 참여 가능',
            exposeTitle: '3천원 적립',
            cautionText: '카드 결제 시 혜택 적용 불가',
        }, {
            promotionSeq: 13,
            promotionName: '대구이월드',
            promotionDescription: '포인트·머니·카드 QR 결제 시',
            exposeTitle: '50% 할인',
            acmRate: 50,
        }, {
            promotionSeq: 14,
            promotionName: 'GS칼텍스',
            promotionDescription: '에너지플러스 앱 연동하고 네이버페이 QR 포인트·머니 결제 시',
            exposeTitle: '리터당 100원 혜택',
            acmAmount: 100,
        }, {
            promotionSeq: 18,
            promotionName: 'GS25',
            promotionDescription: '와인/위스키 결제 시',
            exposeTitle: '10% 적립',
            acmRate: 10,
            cautionText: '카드 결제 시 혜택 적용 불가',
        }, {
            promotionSeq: 19,
            promotionName: 'KT',
            promotionDescription: '간편결제 납부는 머니/포인트로만 가능합니다.',
            exposeTitle: '2천원 적립',
            acmAmount: 2_000,
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers[0].offer.compatibility.allowedFundingTypes).toEqual(['MONEY', 'POINTS']);
        expect(offers[0].offer.condition.requiresEnrollment).toBe(false);
        expect(offers[1].offer.compatibility.allowedFundingTypes)
            .toEqual(['MONEY', 'POINTS', 'CARD']);
        expect(offers[2].offer.condition.requiresEnrollment).toBe(true);
        expect(offers[3].offer.compatibility.allowedFundingTypes).toEqual(['MONEY', 'POINTS']);
        expect(offers[4].offer.compatibility.allowedFundingTypes).toEqual(['MONEY', 'POINTS']);
    });

    it('publishes exact Npay rates and informational maxima but reviews conflicting thresholds', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 15,
            promotionName: '네파',
            promotionDescription: '포인트·머니 1만원 이상 결제 시',
            exposeTitle: '10% 적립(최대 5만원)',
            acmRate: 10,
            limitAcmAmount: 50_000,
        }, {
            promotionSeq: 16,
            promotionName: '골프존마켓',
            promotionDescription: '30/50/100만원 이상 결제 시',
            exposeTitle: '최대 7만원 적립',
            acmAmount: 70_000,
        }, {
            promotionSeq: 17,
            promotionName: '오늘의집',
            promotionDescription: '9만원 이상 결제 시',
            exposeTitle: '1,500원 적립',
            acmAmount: 1_500,
            applyBasisAmount: 100_000,
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers[0].autoPublish).toBe(true);
        expect(offers[0].offer.action.maxBenefit).toBe(50_000);
        expect(offers[1].autoPublish).toBe(true);
        expect(offers[1].offer.action.valueSemantics).toBe('UP_TO');
        expect(offers[2].autoPublish).toBe(false);
        expect(offers[2].warnings.join(' ')).toContain('기준금액');
    });

    it('parses comma amounts and routes lottery or cumulative rewards safely', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 20,
            promotionName: '오늘의집',
            promotionDescription: 'Npay로 10만원 이상 결제 시 추첨 1,200명',
            exposeTitle: '12,000원 적립',
        }, {
            promotionSeq: 21,
            promotionName: '코스트코X현대카드',
            promotionDescription: '누적 30만원 이상 결제 시',
            exposeTitle: '10,000원 캐시백',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers).toHaveLength(2);
        expect(offers.map(item => item.offer.action.value)).toEqual([12_000, 10_000]);
        expect(offers.every(item => item.autoPublish)).toBe(true);
        expect(offers[0].offer.condition.calculationMode).toBe('INFORMATION_ONLY');
        expect(offers[1].offer.condition).toMatchObject({
            calculationMode: 'CONDITIONAL',
            confirmationRequired: true,
        });
    });

    it('resolves corroborated Npay thresholds but preserves unsupported conflicts', () => {
        const resolved = parseNaverPayPromotions([{
            promotionSeq: 31,
            promotionName: '교보문고',
            promotionDescription: '4.5만원 이상 결제 시',
            exposeTitle: '2천원 적립',
            applyBasisAmount: 40_000,
            cautionText: '해당 이벤트는 4.5만원 이상 결제 시 포인트 2천원 적립 행사입니다.',
        }, {
            promotionSeq: 32,
            promotionName: '보리보리',
            promotionDescription: '9만원 이상 결제 시',
            exposeTitle: '3,500원 적립',
            applyBasisAmount: 100_000,
            linkUrl: 'https://m.boribori.co.kr/plan/367012',
        }, {
            promotionSeq: 33,
            promotionName: '삼성전자',
            promotionDescription: '갤럭시 북6 Basic 모델 구매 시',
            exposeTitle: '1.5만원 적립',
            applyBasisAmount: 100_000,
            cautionText: '최종 100만원 이상 결제 시 1.5만P 지급되며 대상 모델에만 적용됩니다.',
        }, {
            promotionSeq: 34,
            promotionName: '카시나',
            promotionDescription: '5만원 이상 결제 시',
            exposeTitle: '최대 5천원 적립',
            applyBasisAmount: 100_000,
            cautionText: 'Npay로 5만원/ 20만원 이상 결제 시 1천원/ 5천원 추가적립 행사입니다.',
        }], 'ONLINE', 'https://pay.naver.com/benefit/payment/list');
        const unresolved = parseNaverPayPromotions([{
            promotionSeq: 41,
            promotionName: 'W컨셉',
            promotionDescription: '12만원 이상 결제 시',
            exposeTitle: '3천원 즉시할인',
            applyBasisAmount: 100_000,
            linkUrl: 'https://display.wconcept.co.kr/',
        }, {
            promotionSeq: 42,
            promotionName: '식봄',
            promotionDescription: '5만원 이상 결제 시 (추첨 3천명)',
            exposeTitle: '5천원 적립',
            applyBasisAmount: 100_000,
            linkUrl: 'https://www.foodspring.co.kr/',
        }, {
            promotionSeq: 43,
            promotionName: '오늘의집',
            promotionDescription: '9만원 이상 결제 시',
            exposeTitle: '1,500원 적립',
            applyBasisAmount: 100_000,
            linkUrl: 'https://store.ohou.se/ranks?type=best',
        }, {
            promotionSeq: 44,
            promotionName: '예스24 티켓',
            promotionDescription: '9만원 이상 결제 시 (선착순 1만 5천명)',
            exposeTitle: '2천원 적립',
            applyBasisAmount: 50_000,
            cautionText: 'Npay로 9만원 이상 결제 시 2천원 적립. 1건의 결제가 7만원 이상이어야 합니다.',
            linkUrl: 'https://m.ticket.yes24.com/event/PromotionInfo.aspx?id=3986',
        }], 'ONLINE', 'https://pay.naver.com/benefit/payment/list');

        expect(resolved.every(item => item.autoPublish)).toBe(true);
        expect(resolved.map(item => item.offer.condition.minSpend)).toEqual([
            45_000,
            90_000,
            1_000_000,
            50_000,
        ]);
        expect(resolved[3].offer.condition.calculationMode).toBe('INFORMATION_ONLY');
        expect(unresolved).toHaveLength(4);
        expect(unresolved.every(item => !item.autoPublish)).toBe(true);
        expect(unresolved.every(item => item.offer.condition.manualCheckRequired)).toBe(true);
    });

    it('publishes composite Npay descriptions as information and keeps a first charge conditional', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 51,
            promotionName: '서울 맛동여지도',
            promotionDescription: 'N예약하고 커넥트로 결제하면',
            exposeTitle: '2천원 + 20% 추가적립',
            cautionText: '서울 맛동여지도 홍대.마포',
        }, {
            promotionSeq: 52,
            promotionName: '쁘렝땅 오스만',
            promotionDescription: '188유로 이상 결제 시',
            exposeTitle: '음료 제공 및 5%할인 & 12%택스리펀',
        }, {
            promotionSeq: 53,
            promotionName: '모바일티머니',
            promotionDescription: 'Npay 머니로 1만원 이상 첫 충전 시',
            exposeTitle: '1천원 충전쿠폰 100% 지급',
            applyBasisAmount: 100_000,
            linkUrl: 'https://mkt.naver.com/event/mo/npay-tmoney_2608',
            cautionText: '모바일티머니 1천원 충전쿠폰은 네이버페이로 첫 충전 다음날 지급됩니다.',
        }, {
            promotionSeq: 54,
            promotionName: '이니스프리',
            promotionDescription: '2만원 이상 결제 시',
            exposeTitle: '5천원 적립',
            cautionText: '기간 내 1회 적립 가능합니다.',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers.every(item => item.autoPublish)).toBe(true);
        expect(offers.slice(0, 2).every(item => (
            item.offer.condition.calculationMode === 'INFORMATION_ONLY'
        ))).toBe(true);
        expect(offers.slice(0, 2).map(item => (
            applyPromotionSemanticAnalysis(item, classifyPromotionWithRules(item)).autoPublish
        ))).toEqual([true, true]);
        expect(offers[2].offer).toMatchObject({
            action: { type: 'FLAT', value: 1_000 },
            condition: {
                minSpend: 10_000,
                firstPaymentOnly: true,
                calculationMode: 'CONDITIONAL',
            },
        });
        expect(offers[3]).toMatchObject({
            semanticScopeLocked: true,
            offer: {
                condition: {
                    minSpend: 20_000,
                    applicabilityScope: 'STORE_WIDE',
                },
            },
        });
    });

    it('structures Npay participation counts and per-use caps written in the notice text', () => {
        const october = Date.parse('2026-10-01T00:00:00+09:00');
        const offers = parseNaverPayPromotions([{
            promotionSeq: 70,
            promotionName: 'SK에너지',
            promotionDescription: 'Npay x 삼성페이 5만원 이상 결제 시',
            exposeTitle: '3천원 적립',
            cautionText: '익월 적립\n월 1회 참여 가능',
        }, {
            promotionSeq: 71,
            promotionName: 'CU',
            promotionDescription: '도시락 전 상품 결제 시',
            exposeTitle: '40% 할인',
            acmRate: 40,
            cautionText: '기간 내 4회, 1회 4,000원 할인 한도',
            promotionStartDateTime: october,
            promotionEndDateTime: Date.parse('2026-10-31T23:59:59+09:00'),
        }, {
            promotionSeq: 72,
            promotionName: '카페인중독',
            promotionDescription: '포인트·머니 1만원 이상 결제 시',
            exposeTitle: '3천원 적립',
            cautionText: '매주 1회(월~일) 참여 가능',
        }, {
            promotionSeq: 73,
            promotionName: '이니스프리',
            promotionDescription: '2만원 이상 결제 시',
            exposeTitle: '5천원 적립',
            cautionText: '기간 내 1회 적립 가능합니다.',
            promotionStartDateTime: october,
            promotionEndDateTime: Date.parse('2027-01-31T23:59:59+09:00'),
        }, {
            promotionSeq: 75,
            promotionName: '명륜진사갈비',
            promotionDescription: '포인트·머니 43,800원 이상 결제 시',
            exposeTitle: '6천원 적립',
            cautionText: '기간 내 1인 1회 참여 가능',
            promotionStartDateTime: october,
            promotionEndDateTime: Date.parse('2026-11-30T23:59:59+09:00'),
        }, {
            promotionSeq: 76,
            promotionName: '휴메이크 휘트니스',
            promotionDescription: '20만원 이상 결제 시',
            exposeTitle: '2만원 적립',
            cautionText: '행사 기간 중 회원(ID)당 1회 참여 가능',
            promotionStartDateTime: october,
            promotionEndDateTime: Date.parse('2026-12-31T23:59:59+09:00'),
        }, {
            promotionSeq: 74,
            promotionName: '올리브영',
            promotionDescription: '1만원 이상 결제 시',
            exposeTitle: '2천원 적립',
            cautionText: '11월 1회 지급 예정',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers[0].offer.limitConfig).toEqual({ monthlyCount: 1 });
        expect(offers[0].offer.condition.calculationMode).toBe('CALCULABLE');
        expect(offers[1].offer.limitConfig).toEqual({ yearlyCount: 4 });
        expect(offers[1].offer.action).toMatchObject({ type: 'PERCENT', value: 40, maxBenefit: 4_000 });
        expect(offers[2].offer.limitConfig).toEqual({});
        expect(offers[2].offer.condition).toMatchObject({
            calculationMode: 'CONDITIONAL',
            confirmationRequired: true,
            requiredNote: '행사 참여 횟수 한도를 이미 채웠는지 확인해야 합니다.',
        });
        expect(offers[2].offer.condition.requiredInputs).toContain('TARGET_ELIGIBILITY');
        expect(offers[3].offer.limitConfig).toEqual({});
        expect(offers[3].offer.condition.calculationMode).toBe('CONDITIONAL');
        expect(offers[4].offer.limitConfig).toEqual({ yearlyCount: 1 });
        expect(offers[5].offer.limitConfig).toEqual({ yearlyCount: 1 });
        expect(offers[6].offer.limitConfig).toEqual({});
        expect(offers[6].offer.condition.calculationMode).toBe('CALCULABLE');
    });

    it('reads Npay online rewards that only carry an amount or rate without a display title', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 80,
            promotionName: '컬리',
            promotionDescription: '10만원 이상 결제 시',
            exposeTitle: null,
            acmAmount: 5_000,
        }, {
            promotionSeq: 81,
            promotionName: '요기요',
            promotionDescription: '2.8만원 이상 결제 시',
            exposeTitle: null,
            acmRate: 3,
        }], 'ONLINE', 'https://pay.naver.com/benefit/payment/list');

        expect(offers).toHaveLength(2);
        expect(offers[0].offer).toMatchObject({
            title: '컬리 5,000원 적립',
            layer: 'POST_REWARD',
            action: { type: 'FLAT', value: 5_000 },
            condition: { minSpend: 100_000 },
        });
        expect(offers[1].offer).toMatchObject({
            title: '요기요 3% 적립',
            action: { type: 'POINTS', value: 3 },
            condition: { minSpend: 28_000 },
        });
    });

    it('keeps Npay store and category exclusions out of unrestricted calculations', () => {
        const offers = parseNaverPayPromotions([{
            promotionSeq: 61,
            promotionName: '경기광주휴게소',
            promotionDescription: '포인트·머니 1만원 이상 결제 시',
            exposeTitle: '50% 적립',
            acmRate: 50,
            cautionText: '일부 브랜드 매장에서는 혜택 적용 불가\n편의점 내 담배 결제 시 혜택 적용 불가',
        }, {
            promotionSeq: 62,
            promotionName: '찜카',
            promotionDescription: '국내렌트카 5만원 이상 결제 시',
            exposeTitle: '최대 5천원 즉시할인',
        }], 'DOMESTIC_INSTORE', 'https://pay.naver.com/benefit/payment/list');
        const classified = offers.map(item => applyPromotionSemanticAnalysis(
            item,
            classifyPromotionWithRules(item),
        ));

        expect(classified[0].offer.condition).toMatchObject({
            applicabilityScope: 'PRODUCT_SET',
            eligibleItemSummary: '편의점 내 담배 결제 시 혜택 적용 불가',
        });
        expect(classified[0].offer.condition.requiredInputs).toEqual(
            expect.arrayContaining(['ELIGIBLE_ITEM_AMOUNT', 'STORE_ELIGIBILITY']),
        );
        expect(classified[1].offer.condition).toMatchObject({
            applicabilityScope: 'CATEGORY',
            calculationMode: 'INFORMATION_ONLY',
            headlineEligible: false,
        });
        expect(classified.every(item => item.autoPublish)).toBe(true);
    });
});
