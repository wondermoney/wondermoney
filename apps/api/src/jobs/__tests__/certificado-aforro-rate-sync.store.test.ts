import { describe, expect, it } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { sqlQuery } from '@app/database/sql';
import { createRateSyncStore } from '@app/jobs/certificado-aforro-rate-sync.worker';
import { CertificadoAforroRatePeriod } from '@entity/CertificadoAforroRatePeriod';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';

/*
 * Which months a series already holds a rate for decides which months the daily sync fills in
 * again. A month read as synced when it is not stays missing for good; one read as missing when it
 * is synced is re-read from IGCP every day.
 */
describe('rate sync store: synced months', () => {
  const db = useTestDatabase();

  async function seedSeries() {
    const em = db.em();
    const type = em.create(FinancialAssetType, { name: 'Certificado de Aforro' }, { partial: true });
    const serieF = em.create(FinancialAsset, { financialAssetTypeKey: type, name: 'Série F', symbol: 'CA-SERIE-F' }, { partial: true });
    const serieE = em.create(FinancialAsset, { financialAssetTypeKey: type, name: 'Série E', symbol: 'CA-SERIE-E' }, { partial: true });
    await em.flush();

    const rate = (asset: FinancialAsset, effectiveMonth: string, deletedAt?: Date) =>
      em.create(CertificadoAforroRatePeriod, { baseRateBps: 250, deletedAt, effectiveMonth: new Date(`${effectiveMonth}T00:00:00Z`), financialAssetKey: asset }, { partial: true });
    rate(serieF, '2025-10-01');
    rate(serieF, '2026-09-01');
    rate(serieF, '2026-10-01', new Date());
    rate(serieF, '2026-11-01');
    rate(serieE, '2026-10-01');
    await em.flush();
    return { serieE, serieF };
  }

  it("returns the series' own live months from the given month on, as YYYY-MM-01", async () => {
    const { serieE, serieF } = await seedSeries();
    const store = createRateSyncStore(sqlQuery(db.em()));

    // 2025-10 is before the window, 2026-10 is soft-deleted, and Série E's October is another series.
    await expect(store.findSyncedMonths(serieF.financialAssetKey, '2025-11-01').then((months) => months.toSorted())).resolves.toEqual(['2026-09-01', '2026-11-01']);
    await expect(store.findSyncedMonths(serieE.financialAssetKey, '2025-11-01')).resolves.toEqual(['2026-10-01']);
  });

  it('lets a backfilled month count as synced on the next run', async () => {
    const { serieF } = await seedSeries();
    const store = createRateSyncStore(sqlQuery(db.em()));

    await store.upsertRatePeriod({ baseRateBps: 250, effectiveMonth: '2026-10-01', financialAssetKey: serieF.financialAssetKey });

    await expect(store.findSyncedMonths(serieF.financialAssetKey, '2025-11-01').then((months) => months.toSorted())).resolves.toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
  });

  it("reads a series' own live row for a month, with its value and provenance", async () => {
    const { serieE, serieF } = await seedSeries();
    const store = createRateSyncStore(sqlQuery(db.em()));

    await expect(store.findRatePeriod(serieF.financialAssetKey, '2026-09-01')).resolves.toEqual({ baseRateBps: 250, source: 'IGCP_PDF_SCRAPE' });
    // Soft-deleted, another month, and Série E's October are not Série F's row.
    await expect(store.findRatePeriod(serieF.financialAssetKey, '2026-10-01')).resolves.toBeUndefined();
    await expect(store.findRatePeriod(serieF.financialAssetKey, '2026-08-01')).resolves.toBeUndefined();
    await expect(store.findRatePeriod(serieE.financialAssetKey, '2026-11-01')).resolves.toBeUndefined();
    await expect(store.findRatePeriod(serieE.financialAssetKey, '2026-10-01')).resolves.toEqual({ baseRateBps: 250, source: 'IGCP_PDF_SCRAPE' });
  });
});
