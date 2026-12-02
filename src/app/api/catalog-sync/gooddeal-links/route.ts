import { db } from '@/db';
import { handleRouteError, readJsonObject } from '@/lib/api-server';
import { noStore, withCatalogSync } from '@/lib/catalog-sync-server';
import { applyGoodDealBrandLinks, parseGoodDealBrandLinkBundle } from '@/lib/gooddeal-brand-links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(request: Request) {
    try {
        const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';
        const result = await withCatalogSync(request, async () => {
            const bundle = parseGoodDealBrandLinkBundle(await readJsonObject(request, MAX_BODY_BYTES));
            return applyGoodDealBrandLinks(db, bundle, { dryRun });
        });
        return Response.json(result, { headers: noStore });
    } catch (error) {
        return handleRouteError(error);
    }
}
