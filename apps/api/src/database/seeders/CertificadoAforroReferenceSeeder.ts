import type { Dictionary } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { Seeder } from '@mikro-orm/seeder';
import { sql } from 'kysely';

import {
  CERTIFICADO_AFORRO_PREMIUM_SCHEDULES,
  CERTIFICADO_AFORRO_RATE_HISTORY,
} from '@app/database/constants/certificado-aforro-reference-data';
import { anyOf, sqlQuery } from '@app/database/sql';
import { CertificadoAforroRateSource } from '@entity/CertificadoAforroRatePeriod';

export interface CertificadoAforroReferenceDataResult {
  premiumBracketsInserted: number;
  ratePeriodsInserted: number;
}

/**
 * The reference data a Certificado de Aforro holding needs in order to be valued at all: each
 * provisioned series' loyalty-premium brackets and its published monthly base-rate history
 * (`constants/certificado-aforro-reference-data.ts`, which cites the source of every figure).
 * Without these rows every lot of a series throws inside the accrual engine and the holding is
 * dropped from the portfolio.
 *
 * `migrate.ts` runs it on every start to bring existing databases up to date. A fresh install
 * gets the same reference data through `ReferenceDataSeeder`:
 *
 * - Missing rate months are inserted. For verified months, a live automatic row with the old
 *   rounded value is updated to the published precision.
 * - A series' premium brackets are added only when the series has no premium row at all, so a
 *   schedule entered or removed by hand is never added to.
 *
 * Needs the `CA-SERIE-*` `financial_asset` rows (`FinancialAssetSeeder`); a series without one is
 * skipped. Rates and premiums are reference data shared by every household: nothing here is
 * scoped to a tenant.
 */
export async function ensureCertificadoAforroReferenceData(em: EntityManager, now: Date = new Date()): Promise<CertificadoAforroReferenceDataResult> {
  return em.transactional(async (tx) => {
    const db = sqlQuery(tx);
    const symbols = [...new Set([...Object.keys(CERTIFICADO_AFORRO_PREMIUM_SCHEDULES), ...Object.keys(CERTIFICADO_AFORRO_RATE_HISTORY)])];
    const assets = await db
      .selectFrom('financial_asset')
      .select(['financial_asset_key', 'symbol'])
      .where(anyOf('symbol', symbols))
      .where('deleted_at', 'is', null)
      .orderBy('financial_asset_key')
      .execute() as { financial_asset_key: number; symbol: string }[];
    const assetKeyBySymbol = new Map<string, number>();
    for (const asset of assets) if (!assetKeyBySymbol.has(asset.symbol)) assetKeyBySymbol.set(asset.symbol, asset.financial_asset_key);

    let premiumBracketsInserted = 0;
    const scheduled = await db
      .selectFrom('certificado_aforro_premium_schedule')
      .select('financial_asset_key')
      .distinct()
      .where(anyOf('financial_asset_key', [...assetKeyBySymbol.values()]))
      .execute() as { financial_asset_key: number }[];
    const assetsWithSchedule = new Set(scheduled.map((row) => row.financial_asset_key));
    for (const [symbol, brackets] of Object.entries(CERTIFICADO_AFORRO_PREMIUM_SCHEDULES)) {
      const financialAssetKey = assetKeyBySymbol.get(symbol);
      if (financialAssetKey === undefined || assetsWithSchedule.has(financialAssetKey) || brackets.length === 0) continue;
      await db
        .insertInto('certificado_aforro_premium_schedule')
        .values(brackets.map((bracket) => ({
          cohort_start_date: bracket.cohortStartDate,
          created_at: now,
          financial_asset_key: financialAssetKey,
          premium_bps: bracket.premiumBps,
          updated_at: now,
          year_from: bracket.yearFrom,
          year_to: bracket.yearTo,
        })))
        .execute();
      premiumBracketsInserted += brackets.length;
    }

    let ratePeriodsInserted = 0;
    for (const [symbol, periods] of Object.entries(CERTIFICADO_AFORRO_RATE_HISTORY)) {
      const financialAssetKey = assetKeyBySymbol.get(symbol);
      if (financialAssetKey === undefined) continue;
      // Only the months the series lacks, live or soft-deleted, are sent: an insert that loses to
      // the unique key still takes a sequence value, and this runs on every start.
      const present = await db
        .selectFrom('certificado_aforro_rate_period')
        .select(['base_rate_bps', 'deleted_at', 'source', sql<string>`to_char(effective_month, 'YYYY-MM-DD')`.as('effective_month')])
        .where('financial_asset_key', '=', financialAssetKey)
        .execute();
      const byMonth = new Map(present.map((row) => [row.effective_month, row]));
      const corrections = periods.flatMap(({ baseRateBps, effectiveMonth }) => {
        const row = byMonth.get(effectiveMonth);
        const legacyRate = Math.round(baseRateBps);
        if (!row || row.deleted_at !== null || row.source === CertificadoAforroRateSource.MANUAL_OVERRIDE
          || baseRateBps === legacyRate || Number(row.base_rate_bps) !== legacyRate) return [];
        return [sql`(${effectiveMonth}::date, ${baseRateBps}::numeric, ${legacyRate}::numeric)`];
      });
      if (corrections.length > 0) {
        await sql`
          update certificado_aforro_rate_period as stored
          set base_rate_bps = verified.rate, updated_at = ${now}
          from (values ${sql.join(corrections)}) as verified(month, rate, legacy_rate)
          where stored.financial_asset_key = ${financialAssetKey}
            and stored.effective_month = verified.month
            and stored.base_rate_bps = verified.legacy_rate
            and stored.deleted_at is null
            and stored.source <> ${CertificadoAforroRateSource.MANUAL_OVERRIDE}
        `.execute(db);
      }
      const missing = periods.filter((period) => !byMonth.has(period.effectiveMonth));
      if (missing.length === 0) continue;
      const [result] = await db
        .insertInto('certificado_aforro_rate_period')
        .values(missing.map((period) => ({
          base_rate_bps: period.baseRateBps,
          created_at: now,
          effective_month: period.effectiveMonth,
          financial_asset_key: financialAssetKey,
          source: CertificadoAforroRateSource.IGCP_PDF_SCRAPE,
          updated_at: now,
        })))
        .onConflict((conflict) => conflict.columns(['financial_asset_key', 'effective_month']).doNothing())
        .execute();
      ratePeriodsInserted += Number(result?.numInsertedOrUpdatedRows ?? 0);
    }

    return { premiumBracketsInserted, ratePeriodsInserted };
  });
}

/** `ReferenceDataSeeder`'s step for a fresh install. It must follow `FinancialAssetSeeder`. */
export class CertificadoAforroReferenceSeeder extends Seeder {
  async run(em: EntityManager, _ctx: Dictionary): Promise<void> {
    await ensureCertificadoAforroReferenceData(em);
  }
}
