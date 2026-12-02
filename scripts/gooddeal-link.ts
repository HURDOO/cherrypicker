import './load-env';

import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../src/db';
import { brands, goodDealBrandLinks } from '../src/db/schema';
import { resolveGoodDealShareLink, saveGoodDealBrandLink } from '../src/lib/gooddeal-brand-links';

/**
 * Stores a GoodDeal brand id on the local DB from a link KakaoPay's share button made.
 *   npm run gooddeal:link -- <https://link.kakaopay.com/_/…> --brand=<brand id or exact name>
 *   npm run gooddeal:link -- list
 * Then send them to production with `npm run catalog:sync -- gooddeal-links --target=<url>`.
 */

const argument = (name: string) => process.argv.find(item => item.startsWith(`--${name}=`))
    ?.slice(name.length + 3);

function findBrand(value: string) {
    const system = isNull(brands.userId);
    const byId = db.select().from(brands).where(and(eq(brands.id, value), system)).get();
    if (byId) return byId;
    const byName = db.select().from(brands).where(and(eq(brands.name, value), system)).all();
    if (byName.length === 1) return byName[0];
    throw new Error(byName.length === 0
        ? `공용 브랜드를 찾지 못했습니다: ${value}`
        : `같은 이름의 브랜드가 여러 개입니다. ID로 지정하세요: ${byName.map(brand => brand.id).join(', ')}`);
}

async function main() {
    const [input] = process.argv.slice(2).filter(item => !item.startsWith('--'));
    if (input === 'list') {
        const rows = db.select({ id: brands.id, name: brands.name, goodDealId: goodDealBrandLinks.goodDealId })
            .from(goodDealBrandLinks).innerJoin(brands, eq(brands.id, goodDealBrandLinks.brandId))
            .orderBy(brands.name).all();
        rows.forEach(row => console.log(`${row.name}\t${row.id}\t${row.goodDealId}`));
        console.log(`${rows.length}개`);
        return;
    }
    const brandValue = argument('brand');
    if (!input || !brandValue) {
        throw new Error('사용법: npm run gooddeal:link -- <공유 링크> --brand=<브랜드 ID 또는 이름> | list');
    }
    const brand = findBrand(brandValue);
    const goodDealId = await resolveGoodDealShareLink(input);
    saveGoodDealBrandLink(db, { brandId: brand.id, goodDealId, verifiedAt: new Date().toISOString() });
    console.log(`${brand.name}(${brand.id}) → ${goodDealId}`);
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
