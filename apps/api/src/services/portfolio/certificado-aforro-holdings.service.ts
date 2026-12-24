import type { EntityManager } from '@mikro-orm/postgresql';
import * as Sentry from '@sentry/node';

import { DI } from '@app/app';
import { SAVINGS_CERTIFICATE_TYPE_NAME } from '@app/constants/savings-certificate';
import { anyOf, sqlQuery, toDate } from '@app/database/sql';
import logger from '@utils/logger';
import { big, roundDisplay } from '@utils/money';

import {
  CERTIFICADO_AFORRO_SERIES_CONSTANTS,
  certificateCapitalizationDate,
  computeCertificateLotValue,
  type ComputeCertificateLotValueResult,
  type PremiumBracket,
  type PremiumScheduleRow,
  type RatePeriod,
  resolvePremiumBrackets,
} from './certificado-aforro-calculation.service';
import { roundCurrency } from './portfolio-currency.utils';
import type { CertificadoAforroLotDetail, HoldingBatch, PortfolioHolding } from './portfolio-holdings.utils';

export { SAVINGS_CERTIFICATE_TYPE_NAME };

/** What the accrual of a set of lots reads: the series' published rates and premiums, and each subscription's tax status. */
export interface CertificateTerms {
  premiumSchedulesByAsset: Map<number, PremiumScheduleRow[]>;
  ratePeriodsByAsset: Map<number, RatePeriod[]>;
  taxExemptByTransactionKey: Map<number, boolean>;
}

interface CertificateLotAccrual extends ComputeCertificateLotValueResult {
  premiumBrackets: PremiumBracket[];
  subscriptionDay: Date;
  taxExempt: boolean;
}

export function isSavingsCertificateBatch(batch: HoldingBatch): boolean {
  return batch.financial_asset_type_name === SAVINGS_CERTIFICATE_TYPE_NAME;
}

/** Loads the {@link CertificateTerms} of `lots`, once for any number of valuation dates. */
export async function loadCertificateTerms(lots: Pick<HoldingBatch, 'financial_asset_key' | 'financial_asset_symbol' | 'transaction_key'>[], em: EntityManager): Promise<CertificateTerms> {
  const db = sqlQuery(em);
  const transactionKeys = lots.map((lot) => lot.transaction_key);
  // Static-mode series (Séries A/B) never read rate/premium data, so none is fetched for them.
  // Unknown symbols are queried anyway rather than guessed at: the valuation skips them with a warn.
  const assetKeys = [...new Set(lots.filter((lot) => !isStaticSeries(lot.financial_asset_symbol)).map((lot) => lot.financial_asset_key))];

  const [rateRows, premiumRows, taxExemptRows] = await Promise.all([
    db.selectFrom('certificado_aforro_rate_period').selectAll().where(anyOf('financial_asset_key', assetKeys)).where('deleted_at', 'is', null).execute() as Promise<
      { base_rate_bps: number | string; effective_month: Date | string; financial_asset_key: number }[]
    >,
    db.selectFrom('certificado_aforro_premium_schedule').selectAll().where(anyOf('financial_asset_key', assetKeys)).where('deleted_at', 'is', null).execute() as Promise<
      { cohort_start_date: Date | null | string; financial_asset_key: number; premium_bps: number; year_from: number; year_to: null | number }[]
    >,
    db.selectFrom('certificado_aforro_subscription_detail').selectAll().where(anyOf('transaction_key', transactionKeys)).execute() as Promise<
      { tax_exempt: boolean; transaction_key: number }[]
    >,
  ]);

  const ratePeriodsByAsset = new Map<number, RatePeriod[]>();
  for (const row of rateRows) {
    const list = ratePeriodsByAsset.get(row.financial_asset_key) ?? [];
    list.push({ baseRateBps: Number(row.base_rate_bps), effectiveMonth: toDate(row.effective_month) });
    ratePeriodsByAsset.set(row.financial_asset_key, list);
  }

  const premiumSchedulesByAsset = new Map<number, PremiumScheduleRow[]>();
  for (const row of premiumRows) {
    const list = premiumSchedulesByAsset.get(row.financial_asset_key) ?? [];
    list.push({
      cohortStartDate: row.cohort_start_date ? toDate(row.cohort_start_date) : null,
      premiumBps: row.premium_bps,
      yearFrom: row.year_from,
      yearTo: row.year_to,
    });
    premiumSchedulesByAsset.set(row.financial_asset_key, list);
  }

  const taxExemptByTransactionKey = new Map(taxExemptRows.map((r) => [r.transaction_key, r.tax_exempt]));

  return { premiumSchedulesByAsset, ratePeriodsByAsset, taxExemptByTransactionKey };
}

/** Mirrors `findPremiumBps` in `certificado-aforro-calculation.service.ts` (not exported there —
 * `computeCertificateLotValue` returns the combined base+premium `rateBps`, not the premium
 * component alone, so the accrual panel's `premiumTierBps` field recomputes it here). */
function findPremiumBpsForYear(brackets: PremiumBracket[], yearsHeld: number): number {
  const bracket = brackets.find((candidate) => yearsHeld >= candidate.yearFrom && (candidate.yearTo == null || yearsHeld <= candidate.yearTo));
  return bracket?.premiumBps ?? 0;
}

function isStaticSeries(symbol: string): boolean {
  return CERTIFICADO_AFORRO_SERIES_CONSTANTS[symbol]?.valuationMode === 'static';
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * The one accrual of a lot, up to the UTC day of `until`: the live valuation reads its last value,
 * a rebuilt history each of its credits. Interest falls due on a day, not at the time of day the
 * subscription was recorded, so every valuation of a day agrees. Throws when no premium cohort
 * applies or no rate was published by the start of a completed quarter.
 */
function accrueCertificateLot(lot: HoldingBatch, terms: CertificateTerms, until: Date): CertificateLotAccrual {
  const constants = CERTIFICADO_AFORRO_SERIES_CONSTANTS[lot.financial_asset_symbol];
  if (!constants) throw new Error(`No series constants for ${lot.financial_asset_symbol}`);
  const subscriptionDay = startOfUtcDay(lot.transaction_date);
  const premiumBrackets = resolvePremiumBrackets(terms.premiumSchedulesByAsset.get(lot.financial_asset_key) ?? [], lot.transaction_date);
  const taxExempt = terms.taxExemptByTransactionKey.get(lot.transaction_key) ?? false;
  const accrual = computeCertificateLotValue({
    asOfDate: startOfUtcDay(until),
    logContext: { symbol: lot.financial_asset_symbol },
    maturityDate: certificateCapitalizationDate(subscriptionDay, constants.termYears * 4),
    premiumBrackets,
    principal: lot.remaining_batch ?? 0,
    rateCapBps: constants.capBps,
    rateFloorBps: constants.floorBps,
    ratePeriods: terms.ratePeriodsByAsset.get(lot.financial_asset_key) ?? [],
    subscriptionDate: subscriptionDay,
    taxExempt,
  });
  return { ...accrual, premiumBrackets, subscriptionDay, taxExempt };
}

/**
 * What `principal` of `lots` (oldest first, as a sale takes them) is worth in euros on the day of
 * `asOfDate`, to the cent, from the accrual the holdings show ({@link accrueCertificateLot}). A
 * static series has no estimate: its interest isn't worked out, and its principal alone would pass
 * for a redemption that earned nothing. Null too when the lots hold less than `principal`, or when
 * one of them can't be valued.
 */
export async function estimateCertificateLotsValue(lots: HoldingBatch[], principal: number, asOfDate: Date, em: EntityManager): Promise<null | number> {
  const taken: HoldingBatch[] = [];
  let left = big(principal);
  for (const lot of lots) {
    if (left.lte(0)) break;
    const held = big(lot.remaining_batch);
    const consumed = held.lt(left) ? held : left;
    if (consumed.lte(0)) continue;
    taken.push({ ...lot, remaining_batch: Number(consumed) });
    left = left.minus(consumed);
  }
  if (taken.length === 0 || left.gt(0) || taken.some((lot) => isStaticSeries(lot.financial_asset_symbol))) return null;

  const terms = await loadCertificateTerms(taken, em);
  try {
    const value = taken.reduce((sum, lot) => sum.plus(big(accrueCertificateLot(lot, terms, asOfDate).accruedValue)), big(0));
    return roundDisplay(value);
  } catch (error) {
    logger.warn({ error, symbol: taken[0]?.financial_asset_symbol }, 'Could not estimate what redeeming a Savings Certificate pays');
    return null;
  }
}

/** A certificate position's worth in euros: its value with interest, and the principal still held. */
export interface CertificatePositionValue {
  principal: number;
  value: number;
}

/** A lot's balance after each credit, oldest first; unknown from `unknownFrom` on. */
interface LotCredits {
  credits: { balance: number; time: number }[];
  unknownFrom: number;
}

/**
 * One certificate position valued on every day of a history, days in ascending order. It gives
 * the figures {@link enrichSavingsCertificateHoldings} gives on that day, from the same accrual
 * ({@link accrueCertificateLot}), but accrues each lot once up to `until` instead of once a day:
 * a lot only changes value when a quarter is credited or a trade changes its principal.
 */
export class CertificatePositionHistory {
  private readonly accruals = new Map<string, LotCredits>();
  private current: 'closed' | 'unknown' | CertificatePositionValue = 'closed';
  private lots: HoldingBatch[] = [];
  private nextChange = Infinity;

  constructor(private readonly terms: CertificateTerms, private readonly until: Date) {}

  /** The open lots from the next valued day on. */
  setLots(lots: HoldingBatch[]): void {
    this.lots = lots.filter((lot) => (lot.remaining_batch ?? 0) > 0);
    this.nextChange = -Infinity;
  }

  /** The position at the close of `day`; 'closed' when no lot is open, 'unknown' when none can be valued. */
  valueOn(day: Date): 'closed' | 'unknown' | CertificatePositionValue {
    if (day.getTime() >= this.nextChange) this.revalue(day.getTime());
    return this.current;
  }

  private accrue(lot: HoldingBatch): LotCredits {
    const creditsOf = (accrual: CertificateLotAccrual) => accrual.quarters.map(({ balance, quarterEnd }) => ({ balance, time: quarterEnd.getTime() }));
    try {
      return { credits: creditsOf(accrueCertificateLot(lot, this.terms, this.until)), unknownFrom: Infinity };
    } catch (error) {
      logger.warn({ error, symbol: lot.financial_asset_symbol, transactionKey: lot.transaction_key }, 'Failed to value Savings Certificate lot, leaving it out of the portfolio history');
    }
    // A missing rate is missing from the first quarter on (later ones carry it forward), and until
    // that quarter ends the lot is worth its principal. A missing premium cohort fails here too.
    try {
      const { subscriptionDay } = accrueCertificateLot(lot, this.terms, lot.transaction_date);
      return { credits: [], unknownFrom: certificateCapitalizationDate(subscriptionDay, 1).getTime() };
    } catch {
      return { credits: [], unknownFrom: -Infinity };
    }
  }

  private creditsOf(lot: HoldingBatch): LotCredits {
    const key = `${lot.transaction_key}:${lot.remaining_batch}`;
    let found = this.accruals.get(key);
    if (!found) {
      found = this.accrue(lot);
      this.accruals.set(key, found);
    }
    return found;
  }

  private revalue(time: number): void {
    this.nextChange = Infinity;
    let principal = 0;
    let value = 0;
    let valued = 0;
    for (const lot of this.lots) {
      const held = lot.remaining_batch ?? 0;
      let balance: number | undefined = held;
      if (!isStaticSeries(lot.financial_asset_symbol)) {
        const { credits, unknownFrom } = this.creditsOf(lot);
        const next = credits.find((credit) => credit.time > time)?.time ?? Infinity;
        this.nextChange = Math.min(this.nextChange, next, unknownFrom > time ? unknownFrom : Infinity);
        balance = time >= unknownFrom ? undefined : credits.findLast((credit) => credit.time <= time)?.balance ?? held;
      }
      if (balance === undefined) continue;
      principal += held;
      value += balance;
      valued++;
    }
    this.current = this.lots.length === 0 ? 'closed' : valued === 0 ? 'unknown' : { principal, value };
  }
}

/**
 * The holding of `lots` when it can't be valued: the principal subscribed, in `currency` or in
 * euros when there is no rate to it, and no value, never zero or its face value.
 */
function unvaluedHolding(lots: HoldingBatch[], currency: string, conversionRate: null | number): PortfolioHolding {
  const first = lots[0]!;
  const principal = lots.reduce((sum, lot) => sum + (lot.remaining_batch ?? 0), 0);
  return {
    allocation: null,
    averageBuyPrice: 1,
    currency,
    currentPrice: null,
    currentValue: null,
    financialAssetCurrencyCode: first.financial_asset_currency_code,
    financialAssetKey: first.financial_asset_key,
    financialAssetLogoUrl: first.financial_asset_logo_url,
    financialAssetName: first.financial_asset_name,
    financialAssetSymbol: first.financial_asset_symbol,
    financialAssetType: first.financial_asset_type_name,
    portfolioKey: first.portfolio_key,
    quantity: conversionRate === null ? principal : roundCurrency(principal * conversionRate),
    unrealizedGains: null,
    unrealizedGainsPercentage: null,
  };
}

/**
 * Values Savings Certificate lots via per-lot accrual (not market price), one PortfolioHolding
 * per (portfolio, asset) pair, summing all open lots of that asset. Must run on batches BEFORE
 * aggregateBatchesIntoAssets collapses their per-lot transaction_date.
 *
 * Per-lot valuation is wrapped in try/catch: `computeCertificateLotValue` and
 * `resolvePremiumBrackets` throw on invalid/missing data (no applicable premium cohort, no rate
 * period at all for a needed month). A single bad or not-yet-seeded lot must not 500 the whole
 * portfolio holdings response — it's skipped (with a warn log) and the rest of the portfolio
 * (including this asset's other lots) still values normally. A holding with no lot left to value
 * is listed without a value ({@link unvaluedHolding}).
 */
export async function enrichSavingsCertificateHoldings(
  batches: HoldingBatch[],
  currency: string,
  asOfDate: Date = new Date(),
  em: EntityManager = DI.em,
): Promise<PortfolioHolding[]> {
  const openBatches = batches.filter((b) => b.remaining_batch != null && b.remaining_batch > 0);
  if (openBatches.length === 0) return [];

  const terms = await loadCertificateTerms(openBatches, em);

  const eurExchangeRow =
    currency === 'EUR'
      ? null
      : await sqlQuery(em)
          .selectFrom('exchange_rate as er')
          .innerJoin('currency as from_c', 'er.from_currency_key', 'from_c.currency_key')
          .innerJoin('currency as to_c', 'er.to_currency_key', 'to_c.currency_key')
          .select('er.rate')
          .where('from_c.code', '=', 'EUR')
          .where('to_c.code', '=', currency)
          .orderBy('er.date', 'desc')
          .limit(1)
          .executeTakeFirst();
  // No rate leaves the certificates unvalued, as it does any other holding: never euros at face value.
  const conversionRate = currency === 'EUR' ? 1 : eurExchangeRow ? Number(eurExchangeRow.rate) : null;

  const lotsByHolding = new Map<string, HoldingBatch[]>();
  for (const batch of openBatches) {
    const key = `${batch.portfolio_key}:${batch.financial_asset_key}`;
    const list = lotsByHolding.get(key) ?? [];
    list.push(batch);
    lotsByHolding.set(key, list);
  }

  const holdings: PortfolioHolding[] = [];
  for (const lots of lotsByHolding.values()) {
    const first = lots[0]!;
    const seriesConstants = CERTIFICADO_AFORRO_SERIES_CONSTANTS[first.financial_asset_symbol];
    if (!seriesConstants) {
      logger.warn({ symbol: first.financial_asset_symbol }, 'No series constants for Savings Certificate symbol, listing it without a value');
      holdings.push(unvaluedHolding(lots, currency, conversionRate));
      continue;
    }

    if (conversionRate === null) {
      holdings.push(unvaluedHolding(lots, currency, conversionRate));
      continue;
    }

    // Static-mode series (Séries A/B): perpetual, no formula — value is whatever the user
    // last declared via BUY/SELL, i.e. `remaining_batch` summed directly. No rate/premium lookup,
    // no computeCertificateLotValue, no certificadoAforroDetail (there is no accrual detail to
    // report). currentValue === principal by definition, so gains are always zero.
    if (seriesConstants.valuationMode === 'static') {
      let totalStaticPrincipal = 0;
      for (const lot of lots) {
        const principal = lot.remaining_batch ?? 0;
        if (principal <= 0) continue;
        totalStaticPrincipal += principal;
      }

      const staticValue = roundCurrency(totalStaticPrincipal * conversionRate);
      holdings.push({
        allocation: null,
        averageBuyPrice: 1,
        currency,
        currentPrice: null,
        currentValue: staticValue,
        financialAssetCurrencyCode: first.financial_asset_currency_code,
        financialAssetKey: first.financial_asset_key,
        financialAssetLogoUrl: first.financial_asset_logo_url,
        financialAssetName: first.financial_asset_name,
        financialAssetSymbol: first.financial_asset_symbol,
        financialAssetType: first.financial_asset_type_name,
        portfolioKey: first.portfolio_key,
        quantity: staticValue,
        unrealizedGains: 0,
        unrealizedGainsPercentage: 0,
        // certificadoAforroDetail intentionally omitted — no accrual detail applies to a static series.
      });
      continue;
    }

    let totalPrincipal = 0;
    let totalAccrued = 0;
    const lotDetails: CertificadoAforroLotDetail[] = [];
    let currentRateBps = 0;
    let premiumTierBps = 0;
    let nextCapitalizationDate: Date | null = null;

    for (const lot of lots) {
      const principal = lot.remaining_batch ?? 0;
      if (principal <= 0) continue;

      try {
        const { accruedValue, currentQuarter, premiumBrackets, quarters, subscriptionDay, taxExempt } = accrueCertificateLot(lot, terms, asOfDate);
        totalPrincipal += principal;
        totalAccrued += accruedValue;

        const lastQuarter = quarters.at(-1);
        // Years held describes the quarter the lot is accruing in RIGHT NOW, not the last one that
        // capitalised. Deriving it from completed quarters alone (`(length - 1) / 4`) lags reality
        // by a quarter at every year boundary — a lot that has just completed its 4th quarter is in
        // holding year 2 and already earning year-2's premium, not still in year 1. `currentQuarter`
        // is null only for a matured lot (or an unprovisioned series), where the last completed
        // quarter genuinely is the most recent truth.
        const yearsHeld = currentQuarter?.yearsHeld ?? (quarters.length > 0 ? Math.floor((quarters.length - 1) / 4) + 1 : 1);
        // Convert to the portfolio's currency and round the same way the aggregate
        // currentValue/initialInvestment below are — these raw EUR values otherwise leak
        // un-rounded floating-point compounding artifacts, and (for non-EUR portfolios) a
        // silent EUR/portfolio-currency mismatch, into the API response.
        lotDetails.push({
          accruedValue: roundCurrency(accruedValue * conversionRate),
          principal: roundCurrency(principal * conversionRate),
          subscriptionDate: lot.transaction_date.toISOString(),
          taxExempt,
          transactionKey: lot.transaction_key,
          yearsHeld,
        });

        // Representative rate/premium/next-capitalization shown for the holding: taken from the
        // first successfully-valued lot (deterministic, matches the seriesConstants/asset metadata
        // already sourced from `first` above). Lots subscribed at different dates can legally sit
        // on different premium tiers; the accrual panel surfaces per-lot detail via `lots[]` for that.
        if (nextCapitalizationDate === null) {
          // All three describe the CURRENTLY-ACCRUING quarter. Reading them off `quarters.at(-1)`
          // instead reports the last *completed* quarter — which is zero/absent for a brand-new lot
          // (the most common case, since Série F is open for new subscriptions), and one tier stale
          // at every anniversary. Fall back to the last completed quarter only when there is no
          // current one (matured lot / no rate data), never in the ordinary case.
          currentRateBps = currentQuarter?.rateBps ?? lastQuarter?.rateBps ?? 0;
          premiumTierBps = currentQuarter?.premiumBps ?? findPremiumBpsForYear(premiumBrackets, yearsHeld);
          // At the subscription's own time of day, so a client reads the same calendar day for both.
          const due = currentQuarter?.quarterEnd ?? certificateCapitalizationDate(subscriptionDay, quarters.length + 1);
          nextCapitalizationDate = new Date(due.getTime() + lot.transaction_date.getTime() - subscriptionDay.getTime());
        }
      } catch (error) {
        logger.warn(
          { error, symbol: lot.financial_asset_symbol, transactionKey: lot.transaction_key },
          'Failed to value Savings Certificate lot, skipping it from holdings valuation',
        );
      }
    }

    // Every lot for this asset failed to value (e.g. no seeded rate/premium data yet). The holding
    // is listed without a value, as any holding with no price is, so the totals that leave it out
    // say they are incomplete, and it alerts. A single failed lot among several is already covered
    // by the per-lot warn above; this is the total-loss case only.
    //
    // The symbol is in both the message and the `series` tag on purpose. Série C is a KNOWN,
    // deliberate provisioning gap (nothing IGCP still publishes gives its rates or premiums; see
    // `certificado-aforro-reference-data.ts`), so `CA-SERIE-C` events here are expected background
    // noise a triager can filter out by tag; `CA-SERIE-D`/`E`/`F` events are NOT — those series are
    // provisioned, so a failure there is a real bug or a data regression. Same code path, visibly different severity, no
    // branch that could drift out of sync with which series are actually seeded.
    if (lotDetails.length === 0) {
      const symbol = first.financial_asset_symbol;
      Sentry.captureMessage(`Savings Certificate holding failed to value — provisioning gap (${symbol})`, {
        extra: {
          assetName: first.financial_asset_name,
          financialAssetKey: first.financial_asset_key,
          lotCount: lots.length,
          portfolioKey: first.portfolio_key,
          premiumScheduleRowCount: (terms.premiumSchedulesByAsset.get(first.financial_asset_key) ?? []).length,
          ratePeriodCount: (terms.ratePeriodsByAsset.get(first.financial_asset_key) ?? []).length,
          transactionKeys: lots.map((lot) => lot.transaction_key),
        },
        level: 'warning',
        tags: { feature: 'certificado-aforro', series: symbol },
      });
      logger.warn(
        { lotCount: lots.length, portfolioKey: first.portfolio_key, symbol },
        'Every Savings Certificate lot failed to value — listing the holding without a value',
      );
      holdings.push(unvaluedHolding(lots, currency, conversionRate));
      continue;
    }

    const currentValue = roundCurrency(totalAccrued * conversionRate);
    const initialInvestment = roundCurrency(totalPrincipal * conversionRate);
    const unrealizedGains = roundCurrency(currentValue - initialInvestment);

    holdings.push({
      allocation: null, // recomputed by recomputeAllocation across the combined holding set
      averageBuyPrice: 1,
      certificadoAforroDetail: {
        currentRateBps,
        lots: lotDetails,
        nextCapitalizationDate: (nextCapitalizationDate ?? asOfDate).toISOString(),
        premiumTierBps,
      },
      currency,
      currentPrice: null,
      currentValue,
      financialAssetCurrencyCode: first.financial_asset_currency_code,
      financialAssetKey: first.financial_asset_key,
      financialAssetLogoUrl: first.financial_asset_logo_url,
      financialAssetName: first.financial_asset_name,
      financialAssetSymbol: first.financial_asset_symbol,
      financialAssetType: first.financial_asset_type_name,
      portfolioKey: first.portfolio_key,
      quantity: roundCurrency(totalPrincipal * conversionRate),
      unrealizedGains,
      unrealizedGainsPercentage: initialInvestment !== 0 ? (unrealizedGains / initialInvestment) * 100 : null,
    });
  }

  return holdings;
}
