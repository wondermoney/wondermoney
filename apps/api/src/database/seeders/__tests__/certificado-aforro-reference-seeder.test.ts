import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import {
  CERTIFICADO_AFORRO_PREMIUM_SCHEDULES,
  CERTIFICADO_AFORRO_RATE_HISTORY,
} from '@app/database/constants/certificado-aforro-reference-data';
import { sqlQuery } from '@app/database/sql';
import { CertificadoAforroPremiumSchedule } from '@entity/CertificadoAforroPremiumSchedule';
import { CertificadoAforroRatePeriod, CertificadoAforroRateSource } from '@entity/CertificadoAforroRatePeriod';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { enrichSavingsCertificateHoldings, SAVINGS_CERTIFICATE_TYPE_NAME } from '@service/portfolio/certificado-aforro-holdings.service';
import type { HoldingBatch } from '@service/portfolio/portfolio-holdings.utils';

import { ensureCertificadoAforroReferenceData } from '../CertificadoAforroReferenceSeeder';

/*
 * The certificado de aforro rates and premiums every instance needs to value a holding. A database
 * gets them on its next start. A verified older rate stored at whole-basis-point precision can be
 * corrected. Manual and deleted rows keep their data.
 */
describe('certificado de aforro reference data', () => {
  const db = useTestDatabase();

  async function seedSeriesAssets(): Promise<Record<'C' | 'D' | 'E' | 'F', FinancialAsset>> {
    const em = db.em();
    const eur = em.create(Currency, { code: 'EUR', num: '978' }, { partial: true });
    const type = em.create(FinancialAssetType, { name: SAVINGS_CERTIFICATE_TYPE_NAME }, { partial: true });
    const asset = (series: string) => em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: `Certificado de Aforro — Série ${series}`, symbol: `CA-SERIE-${series}` }, { partial: true });
    const assets = { C: asset('C'), D: asset('D'), E: asset('E'), F: asset('F') };
    await em.flush();
    return assets;
  }

  async function ratesBySymbol() {
    const rows = await sqlQuery(db.em())
      .selectFrom('certificado_aforro_rate_period as rate')
      .innerJoin('financial_asset as asset', 'asset.financial_asset_key', 'rate.financial_asset_key')
      .select(['asset.symbol', 'rate.base_rate_bps', 'rate.source', 'rate.deleted_at', 'rate.updated_at'])
      .select((eb) => eb.fn<string>('to_char', [eb.ref('rate.effective_month'), eb.val('YYYY-MM-DD')]).as('effective_month'))
      .orderBy('asset.symbol')
      .orderBy('rate.effective_month')
      .execute() as { base_rate_bps: number; deleted_at: null | string; effective_month: string; source: string; symbol: string; updated_at: string }[];
    const bySymbol: Record<string, typeof rows> = {};
    for (const row of rows) (bySymbol[row.symbol] ??= []).push({ ...row, base_rate_bps: Number(row.base_rate_bps) });
    return bySymbol;
  }

  async function premiumsBySymbol() {
    const rows = await db.em().find(CertificadoAforroPremiumSchedule, {}, { orderBy: { yearFrom: 'asc' }, populate: ['financialAssetKey'] });
    const bySymbol: Record<string, { premiumBps: number; yearFrom: number; yearTo: null | number | undefined }[]> = {};
    for (const row of rows) (bySymbol[row.financialAssetKey.symbol] ??= []).push({ premiumBps: row.premiumBps, yearFrom: row.yearFrom, yearTo: row.yearTo });
    return bySymbol;
  }

  it('gives Séries D, E and F every published month and their premium schedule, and Série C nothing', async () => {
    await seedSeriesAssets();

    await ensureCertificadoAforroReferenceData(db.em());

    const rates = await ratesBySymbol();
    for (const symbol of ['CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-F']) {
      expect(rates[symbol]!.map((row) => [row.effective_month, row.base_rate_bps])).toEqual(
        CERTIFICADO_AFORRO_RATE_HISTORY[symbol]!.map((period) => [period.effectiveMonth, period.baseRateBps]),
      );
    }
    expect(rates['CA-SERIE-C']).toBeUndefined();

    const premiums = await premiumsBySymbol();
    expect(premiums['CA-SERIE-D']).toEqual([
      { premiumBps: 50, yearFrom: 2, yearTo: 5 },
      { premiumBps: 100, yearFrom: 6, yearTo: 10 },
    ]);
    expect(premiums['CA-SERIE-F']).toHaveLength(CERTIFICADO_AFORRO_PREMIUM_SCHEDULES['CA-SERIE-F']!.length);
    expect(premiums['CA-SERIE-C']).toBeUndefined();
  });

  it('adds nothing, changes nothing and uses up no row keys on a second run', async () => {
    const { D } = await seedSeriesAssets();
    await ensureCertificadoAforroReferenceData(db.em(), new Date('2026-11-30T10:00:00Z'));
    const ratesBefore = await ratesBySymbol();
    const premiumsBefore = await premiumsBySymbol();

    const second = await ensureCertificadoAforroReferenceData(db.em(), new Date('2026-12-01T10:00:00Z'));

    expect(second).toEqual({ premiumBracketsInserted: 0, ratePeriodsInserted: 0 });
    expect(await ratesBySymbol()).toEqual(ratesBefore);
    expect(await premiumsBySymbol()).toEqual(premiumsBefore);
    // Nothing was even attempted: the next row takes the key right after the last one.
    const [{ last }] = await sqlQuery(db.em()).selectFrom('certificado_aforro_rate_period').select((eb) => eb.fn.max('certificado_aforro_rate_period_key').as('last')).execute() as [{ last: number }];
    const em = db.em();
    const next = em.create(CertificadoAforroRatePeriod, { baseRateBps: 75, effectiveMonth: new Date('2030-01-01T00:00:00Z'), financialAssetKey: D, source: CertificadoAforroRateSource.MANUAL_OVERRIDE }, { partial: true });
    await em.flush();
    expect(next.certificadoAforroRatePeriodKey).toBe(last + 1);
  });

  it('fills only the missing months, keeping a manual override, a synced month and a deleted month as they were', async () => {
    const assets = await seedSeriesAssets();
    const em = db.em();
    const existing = {
      deleted: em.create(CertificadoAforroRatePeriod, { baseRateBps: 70, deletedAt: new Date('2026-01-01T00:00:00Z'), effectiveMonth: new Date('2017-01-01T00:00:00Z'), financialAssetKey: assets.D, source: CertificadoAforroRateSource.IGCP_PDF_SCRAPE }, { partial: true }),
      manual: em.create(CertificadoAforroRatePeriod, { baseRateBps: 75, effectiveMonth: new Date('2016-08-01T00:00:00Z'), financialAssetKey: assets.D, source: CertificadoAforroRateSource.MANUAL_OVERRIDE }, { partial: true }),
      synced: em.create(CertificadoAforroRatePeriod, { baseRateBps: 348, effectiveMonth: new Date('2026-08-01T00:00:00Z'), financialAssetKey: assets.D, source: CertificadoAforroRateSource.IGCP_PDF_SCRAPE }, { partial: true }),
    };
    await em.flush();
    const before = (await ratesBySymbol())['CA-SERIE-D']!;

    const result = await ensureCertificadoAforroReferenceData(db.em());

    const after = (await ratesBySymbol())['CA-SERIE-D']!;
    for (const month of ['2016-08-01', '2017-01-01', '2026-08-01']) {
      expect(after.find((row) => row.effective_month === month)).toEqual(before.find((row) => row.effective_month === month));
    }
    expect(after.find((row) => row.effective_month === '2016-08-01')).toMatchObject({ base_rate_bps: 75, source: 'MANUAL_OVERRIDE' });
    expect(after.find((row) => row.effective_month === '2017-01-01')?.deleted_at).not.toBeNull();
    expect(after.find((row) => row.effective_month === '2026-08-01')?.base_rate_bps).toBe(348);
    // Every other published month is added.
    expect(after.map((row) => row.effective_month)).toEqual(CERTIFICADO_AFORRO_RATE_HISTORY['CA-SERIE-D']!.map((period) => period.effectiveMonth));
    const seriesTotal = Object.values(CERTIFICADO_AFORRO_RATE_HISTORY).reduce((total, periods) => total + periods.length, 0);
    expect(result.ratePeriodsInserted).toBe(seriesTotal - Object.keys(existing).length);
  });

  it('does not add to a premium schedule that is already there', async () => {
    const assets = await seedSeriesAssets();
    const em = db.em();
    em.create(CertificadoAforroPremiumSchedule, { cohortStartDate: null, financialAssetKey: assets.D, premiumBps: 40, yearFrom: 3, yearTo: 10 }, { partial: true });
    await em.flush();

    await ensureCertificadoAforroReferenceData(db.em());

    expect((await premiumsBySymbol())['CA-SERIE-D']).toEqual([{ premiumBps: 40, yearFrom: 3, yearTo: 10 }]);
  });

  it('restores verified published precision on old automatic rates and preserves manual and deleted rows', async () => {
    const assets = await seedSeriesAssets();
    const em = db.em();
    const june = new Date('2026-06-01T00:00:00Z');
    const august = new Date('2026-08-01T00:00:00Z');
    for (const rate of [
      { baseRateBps: 322, effectiveMonth: june, financialAssetKey: assets.D, source: CertificadoAforroRateSource.IGCP_PDF_SCRAPE },
      { baseRateBps: 322, effectiveMonth: june, financialAssetKey: assets.E, source: CertificadoAforroRateSource.MANUAL_OVERRIDE },
      { baseRateBps: 222, effectiveMonth: june, financialAssetKey: assets.F, source: CertificadoAforroRateSource.IGCP_PDF_SCRAPE },
      { baseRateBps: 247, deletedAt: august, effectiveMonth: august, financialAssetKey: assets.F, source: CertificadoAforroRateSource.IGCP_PDF_SCRAPE },
    ]) em.create(CertificadoAforroRatePeriod, rate, { partial: true });
    await em.flush();

    await ensureCertificadoAforroReferenceData(db.em(), new Date('2026-12-08T10:00:00Z'));

    const rates = await ratesBySymbol();
    const rateFor = (series: string, month: string) => rates[`CA-SERIE-${series}`]?.find((row) => row.effective_month === month);
    expect(rateFor('D', '2026-06-01')).toMatchObject({ base_rate_bps: 321.5, source: 'IGCP_PDF_SCRAPE' });
    expect(rateFor('E', '2026-06-01')).toMatchObject({ base_rate_bps: 322, source: 'MANUAL_OVERRIDE' });
    expect(rateFor('F', '2026-06-01')).toMatchObject({ base_rate_bps: 221.5, source: 'IGCP_PDF_SCRAPE' });
    expect(rateFor('F', '2026-08-01')?.deleted_at).not.toBeNull();
    expect(rateFor('F', '2026-08-01')?.base_rate_bps).toBe(247);

    await ensureCertificadoAforroReferenceData(db.em(), new Date('2026-12-09T10:00:00Z'));
    expect(await ratesBySymbol()).toEqual(rates);
  });

  it.each([
    ['2024-10-01', '2024-11-01'],
    ['2024-11-01', '2024-10-01'],
  ])('adds the recovered Série E month %s while preserving an override for %s', async (missingMonth, overrideMonth) => {
    const { E } = await seedSeriesAssets();
    const em = db.em();
    em.create(CertificadoAforroRatePeriod, { baseRateBps: 325, effectiveMonth: new Date(`${overrideMonth}T00:00:00Z`), financialAssetKey: E, source: CertificadoAforroRateSource.MANUAL_OVERRIDE }, { partial: true });
    await em.flush();
    const before = (await ratesBySymbol())['CA-SERIE-E']!.find((row) => row.effective_month === overrideMonth);

    await ensureCertificadoAforroReferenceData(db.em());

    const after = (await ratesBySymbol())['CA-SERIE-E']!;
    expect(after.find((row) => row.effective_month === missingMonth)).toMatchObject({ base_rate_bps: 350, source: 'IGCP_PDF_SCRAPE' });
    expect(after.find((row) => row.effective_month === overrideMonth)).toEqual(before);
  });

  describe('valuing a Série D holding', () => {
    const batch = (asset: FinancialAsset, subscribed: string, principal: number): HoldingBatch => ({
      financial_asset_currency_code: 'EUR',
      financial_asset_esg_score: undefined,
      financial_asset_key: asset.financialAssetKey,
      financial_asset_logo_url: undefined,
      financial_asset_name: asset.name ?? asset.symbol,
      financial_asset_symbol: asset.symbol,
      financial_asset_type_name: SAVINGS_CERTIFICATE_TYPE_NAME,
      financial_transaction_type_key: 1,
      portfolio_key: 1,
      quantity: principal,
      remaining_batch: principal,
      transaction_date: new Date(`${subscribed}T00:00:00Z`),
      transaction_key: 1,
      unit_appuser_amount: undefined,
      unit_settlement_amount: 1,
    });

    it('compounds a first-year lot at the rates IGCP announced for each quarter, net of 28% withholding', async () => {
      const { D } = await seedSeriesAssets();
      await ensureCertificadoAforroReferenceData(db.em());

      const [holding] = await enrichSavingsCertificateHoldings([batch(D, '2016-08-15', 10_000)], 'EUR', new Date('2017-08-15T00:00:00Z'));

      // Quarters start in August and November 2016 and February and May 2017; IGCP announced
      // Série D's new-subscription rate for those months as 0,704%, 0,688%, 0,672% and 0,669%.
      // Year 1 earns no loyalty premium.
      // At the full published rates, the capitalized unit quote is €1.00493.
      expect(holding?.currentValue).toBe(10_049.30);
      expect(holding?.certificadoAforroDetail?.lots).toHaveLength(1);
    });

    it('uses each quarter\'s own month, and the year-2 premium, for a lot from the series\' first weeks', async () => {
      const { D } = await seedSeriesAssets();
      await ensureCertificadoAforroReferenceData(db.em());

      const [holding] = await enrichSavingsCertificateHoldings([batch(D, '2015-03-15', 10_000)], 'EUR', new Date('2016-06-15T00:00:00Z'));

      // Quarters start in March, June, September and December 2015 and March 2016, when IGCP's base
      // rate was 1,047%, 0,989%, 0,971%, 0,907% and 0,809%. The fifth quarter is in holding year 2,
      // which adds the 0.5pp premium. A month off either way changes every one of these rates.
      // At the full published rates, the capitalized unit quote is €1.00942.
      expect(holding?.currentValue).toBe(10_094.20);
    });

    it('values a lot bought before 2026-08 through to the present, on the year 6-10 premium', async () => {
      const { D } = await seedSeriesAssets();
      await ensureCertificadoAforroReferenceData(db.em());

      const [holding] = await enrichSavingsCertificateHoldings([batch(D, '2017-09-20', 5000)], 'EUR', new Date('2026-08-25T00:00:00Z'));

      expect(holding?.quantity).toBe(5000);
      expect(holding?.currentValue).toBeGreaterThan(5000);
      // The quarter that began on 2026-06-20 uses June 2026's base rate (3.215%, 321.5 bps) plus the
      // 1.0pp premium of years 6 to 10.
      expect(holding?.certificadoAforroDetail).toMatchObject({ currentRateBps: 321.5 + 100, premiumTierBps: 100 });
    });
  });
});
