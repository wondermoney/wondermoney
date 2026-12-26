import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { sqlQuery } from '@app/database/sql';

import assetPriceService from '../asset-price.service';
import { PortfolioValuation } from '../portfolio-daily-valuation';

// Count tuples fetched in this transaction instead of timing a shared CI server.
// The price indexes are installed by migrations and absent from the entity schema.
describe.runIf(process.env['TEST_POSTGRES_URL'])('historical quotes for the dashboard and snapshots', () => {
  useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });

  it('only reads the requested prices even with years of earlier quotes', async () => {
    const household = await seedHousehold(DI.em);
    const { asset, portfolio } = await seedPortfolio(DI.em, household);
    const key = asset.financialAssetKey;
    const tenantKey = household.tenant.tenantKey;
    const today = new Date('2026-02-01T00:00:00Z');
    const from = new Date('2026-02-02T00:00:00Z');
    const to = new Date('2026-02-03T00:00:00Z');
    await sql`insert into financial_asset_price (date, financial_asset_key, price, volume, source)
      select ${today}::timestamptz - days * interval '1 day', ${key}, 100 + days, 0, 'stooq'
      from generate_series(-2, 2000) days where days <> -1`.execute(sqlQuery(DI.em));
    await sql`analyze financial_asset_price`.execute(sqlQuery(DI.em));

    await DI.em.transactional(async (em) => {
      const fetched = async () => {
        const { rows } = await sql<{ count: number }>`select (seq_tup_read + idx_tup_fetch)::int as count
          from pg_stat_xact_user_tables where relname = 'financial_asset_price'`.execute(sqlQuery(em));
        return rows[0]?.count ?? 0;
      };
      const before = await fetched();
      const prices = await assetPriceService.getPricesAsOf([key, key], today, tenantKey);
      expect(prices.get(key)).toMatchObject({ date: today, price: 100, provider: 'stooq' });
      const dashboard = await fetched();
      // A plan may visit a few more tuples than it returns. Neither query
      // should fetch the thousands of older quotes, whatever the index used.
      expect(dashboard - before).toBeGreaterThan(0);
      expect.soft(dashboard - before).toBeLessThan(10);

      const valuation = await PortfolioValuation.load(em, {
        currencyCode: 'USD', from, method: portfolio.costBasisMethod, tenantKey, timeline: [{
          financial_asset_currency_code: 'USD', financial_asset_key: key, financial_asset_name: asset.name ?? asset.symbol,
          financial_asset_symbol: asset.symbol, financial_asset_type_name: 'Stock',
          financial_transaction_type_key: FINANCIAL_TRANSACTION_TYPES.BUY, itemType: 'TRANSACTION',
          portfolio_key: portfolio.portfolioKey, quantity: 2, transaction_date: new Date('2025-01-01'), transaction_key: 1, unit_settlement_amount: 80,
        }],
        to,
      });
      // The first day has no quote and carries in the latest one. The next
      // day has its own quote, which must not leak into either earlier value.
      expect(valuation.worthOn(from)).toMatchObject({ totalValue: 200 });
      expect(valuation.worthOn(to)).toMatchObject({ totalValue: 196 });
      const snapshots = await fetched();
      expect(snapshots - dashboard).toBeGreaterThan(0);
      expect(snapshots - dashboard).toBeLessThan(10);
    });
  });
});
