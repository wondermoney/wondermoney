import { DI } from '@app/database/di';
import type { KnownTickerResponseDto } from '@app/validators/financial-markets-dtos';
import { FinancialAsset } from '@entity/FinancialAsset';

const MAX_LISTINGS = 10;

/**
 * The listings of a ticker among the assets this server has, the exact one first. A bare ticker also
 * finds the ones with an exchange (`AIR.PA` for `AIR`), since it is often the US listing's. Assets
 * hold reference data that every household shares, and nothing of who holds them.
 */
export async function findKnownListings(ticker: string): Promise<KnownTickerResponseDto['results']> {
  const symbol = ticker.trim().toUpperCase();
  // The cash a portfolio holds is kept as an asset too, but it is not a listing.
  if (symbol.startsWith('CURRENCY_')) return [];
  const assets = await DI.em.find(FinancialAsset, {
    $or: [{ symbol }, { symbol: { $like: `${symbol.replace(/[\\%_]/g, '\\$&')}.%` } }],
    deletedAt: undefined,
  }, { limit: MAX_LISTINGS, orderBy: { symbol: 'asc' }, populate: ['currencyKey', 'financialAssetExchangeKey', 'financialAssetTypeKey'] });
  return assets.map((asset) => ({
    currency: asset.currencyKey?.code ?? null,
    exchange: asset.financialAssetExchangeKey?.acronym ?? null,
    financialAssetId: asset.financialAssetKey,
    isin: asset.isin ?? null,
    name: asset.name ?? null,
    symbol: asset.symbol,
    type: asset.financialAssetTypeKey?.name ?? null,
  }));
}
