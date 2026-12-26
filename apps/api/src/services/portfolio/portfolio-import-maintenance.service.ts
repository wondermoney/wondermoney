
import { sql } from 'kysely';

import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { sqlQuery } from '@app/database/sql';
import type { Enqueue } from '@service/queue/enqueue';

import assetPriceService from './asset-price.service';
import historicalAssetPriceBackfillClient from './historical-asset-price-backfill-client';
import portfolioSnapshotService from './portfolio-snapshot.service';

interface BuyAssetRow {
  earliest_buy_date: Date | string;
  financial_asset_key: number | string;
  symbol: string;
}

interface ImportMaintenanceDeps {
  assetPriceService?: Pick<typeof assetPriceService, 'reaskUnknownSymbols'>;
  em?: typeof DI.em;
  historicalAssetPriceBackfillClient?: Pick<typeof historicalAssetPriceBackfillClient, 'trigger'>;
  portfolioSnapshotService?: typeof portfolioSnapshotService;
}

interface ImportMaintenanceInput {
  earliestTransactionDate?: Date;
  /** The assets of the rows the import added; only these are asked about again. */
  importedAssetKeys?: readonly number[];
  portfolioId: number;
}

class PortfolioImportMaintenanceService {
  async triggerPostImportMaintenance(
    input: ImportMaintenanceInput,
    deps: ImportMaintenanceDeps & { enqueue: Enqueue },
  ): Promise<void> {
    const em = deps.em ?? DI.em;
    const backfillClient = deps.historicalAssetPriceBackfillClient ?? historicalAssetPriceBackfillClient;
    const snapshotService = deps.portfolioSnapshotService ?? portfolioSnapshotService;
    const buyAssets = await this.getPortfolioBuyAssets(input.portfolioId, em);

    // Importing trades is a member's own action on the imported assets, and on no other asset the
    // portfolio holds: a symbol no provider knew is asked for again now, once, rather than left to
    // the back-off. Best-effort inside, and it stops at the first provider failure.
    await (deps.assetPriceService ?? assetPriceService).reaskUnknownSymbols(input.importedAssetKeys ?? []);

    if (buyAssets.length > 0) {
      await backfillClient.trigger({
        items: buyAssets.map((row) => ({
          earliestTransactionDate: toYmd(row.earliest_buy_date),
          financialAssetId: Number(row.financial_asset_key),
          symbol: row.symbol,
        })),
        portfolioId: input.portfolioId,
      }, { enqueue: deps.enqueue, throwOnFailure: true });
      return;
    }

    await snapshotService.backfillSnapshotsForPortfolio(input.portfolioId, input.earliestTransactionDate);
  }

  private async getPortfolioBuyAssets(portfolioId: number, em: typeof DI.em): Promise<BuyAssetRow[]> {
    const { rows } = await sql<BuyAssetRow>`
        SELECT
          ft.financial_asset_key,
          fa.symbol,
          MIN(ft.transaction_date) AS earliest_buy_date
        FROM financial_transaction ft
        INNER JOIN financial_asset fa ON fa.financial_asset_key = ft.financial_asset_key
        WHERE ft.portfolio_key = ${portfolioId}
          AND ft.deleted_at IS NULL
          AND ft.financial_transaction_type_key = ${FINANCIAL_TRANSACTION_TYPES.BUY}
        GROUP BY ft.financial_asset_key, fa.symbol
        ORDER BY ft.financial_asset_key
      `.execute(sqlQuery(em));
    return rows;
  }
}

function toYmd(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString().slice(0, 10);
}

export default new PortfolioImportMaintenanceService();
