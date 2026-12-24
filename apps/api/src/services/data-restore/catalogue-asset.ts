import { isMarketDataEnabled } from '@service/market-data/registry';
import { resolveOrCreateFinancialAsset } from '@service/portfolio/financial-asset.service';
import logger from '@utils/logger';

import { type AssetRef, isinsDiffer } from './restore-format';

/**
 * An asset a restored portfolio trades, from the market-data catalogue: its `financial_asset` key,
 * added to this server's asset list when the catalogue has it. Null without market data, or when
 * the catalogue's best match is a different asset (another symbol and another ISIN, or the same
 * symbol with another known ISIN), so a restore never files a trade under the wrong security.
 */
export async function resolveCatalogueAsset(asset: AssetRef): Promise<null | number> {
  if (!isMarketDataEnabled()) return null;
  try {
    const found = await resolveOrCreateFinancialAsset(asset.symbol);
    const sameSymbol = found.symbol.toUpperCase() === asset.symbol.toUpperCase();
    const sameIsin = asset.isin !== null && found.isin === asset.isin;
    return (sameSymbol && !isinsDiffer(found.isin, asset.isin)) || sameIsin ? found.financialAssetKey : null;
  } catch (error) {
    logger.info({ error, symbol: asset.symbol }, 'Restore could not find an asset in the catalogue');
    return null;
  }
}
