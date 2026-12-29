import { raw } from '@mikro-orm/core';
import { MAX_REPORT_RANGE_DAYS } from '@wondermoney/shared';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { sql } from 'kysely';

import { DI } from '@app/database/di';
import { sqlQuery } from '@app/database/sql';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Loan } from '@entity/Loan';
import { Portfolio } from '@entity/Portfolio';
import { Transaction } from '@entity/Transaction';
import { CHAIN_AMOUNT_SQL } from '@service/account/balance-series.service';
import { ACCOUNT_BALANCE_POPULATE, accountBalanceIn, loadAccountRates } from '@service/currency/account-balance';
import { type CurrencyPair, loadRateTable, rateScope, type RateTable } from '@service/currency/exchange-rate';
import { basisPointsMatching, loadAccountOwnership, memberPartOf, type OwnershipParts, ownershipPartsOf, WHOLE_SHARE } from '@service/household/account-ownership';
import { accountAttributionOf, loadActiveMembers, matchesMemberFilter, type MemberFilter } from '@service/household/member-attribution';
import { loadLoanBalances, loadLoanHistory, type LoanBalances, loanToday } from '@service/loan/loan-balance';
import { calculateOutstandingPrincipalWithAdjustments } from '@service/loan/loan-calculation.service';
import { LoanStatus } from '@service/loan/loan-types';
import { assetValueFor, currentAssetValueFor, loadAssetRates, type LoadedManualAsset, loadVisibleManualAssets, manualAssetRatePairs } from '@service/manual-asset/manual-asset.service';
import { hasKnownValue, knownSummaryTotals } from '@service/net-worth/known-summary-totals';
import { markRecordedMonths, type RecordedPoint } from '@service/net-worth/recorded-months';
import { portfolioCountedInAccount, type PortfolioLinkFields, shouldSuggestPortfolioLink } from '@service/portfolio/portfolio-account-link';
import { type PortfolioSnapshotValue, snapshotInViewerCurrency, historyRatePairs as snapshotRatePairs, storedSnapshotValue } from '@service/portfolio/portfolio-history-currency';
import portfolioHoldingsService from '@service/portfolio/portfolio-holdings.service';
import portfolioSnapshotService from '@service/portfolio/portfolio-snapshot.service';
import { runningBalanceSql } from '@service/transaction/bank-wait';
import { transactionCalendarDay } from '@service/transaction/transaction-date-range';
import { excludeExpired, notExpiredTransactionSql, postedTransactionSql } from '@service/transaction/transaction-status';
import { accountNameOrNull } from '@utils/account-name';
import { addMoney, big, Money, subtractMoney, sumMoney } from '@utils/money';

export interface NetWorthHistoryAccountLike {
  appuserCurrencyBalance?: null | number;
  createdAt?: Date;
  transactionDate?: Date | null;
  transactionKey: number;
}
export type NetWorthHistoryGranularity = 'monthly';
export interface NetWorthHistoryLoanLike {
  amount: number;
  effectiveDate?: Date | null;
}

/**
 * Every total counts what could be valued, as today's net worth does; `isComplete` is false when
 * something counted that day could not be. A total is null when nothing it counts is known, except
 * that `totalNetWorth` stays at zero where a portfolio's recorded zero is all there is: versions before
 * 1.38 wrote zero for one that never had a price. In a month that closes on such a zero, or on a day
 * recorded as partly priced, `isComplete` speaks for the month rather than the day
 * ({@link markRecordedMonths}).
 */
export interface NetWorthHistoryPoint {
  accountsTotal: null | number;
  date: string;
  isComplete: boolean;
  loansTotal: null | number;
  /** Manually valued assets, each at its latest valuation on or before the date. */
  manualAssetsTotal: null | number;
  portfoliosTotal: null | number;
  totalNetWorth: null | number;
  /** The kinds with nothing to count that day: their total is zero for want of items, not a value known to be zero. */
  uncounted: NetWorthRowType[];
}

export interface NetWorthHistoryPortfolioSnapshotLike {
  appuserCurrencyTotalValue?: null | number;
  createdAt?: Date;
  portfolioSnapshotKey: number;
  snapshotDate: Date;
}

export type NetWorthHistoryReadiness = 'empty' | 'insufficient_history' | 'ready';

export interface NetWorthHistorySummary {
  currencyCode: string;
  granularity: 'monthly';
  points: NetWorthHistoryPoint[];
  readiness: NetWorthHistoryReadiness;
}

export type NetWorthRowType = 'accounts' | 'loans' | 'manualAssets' | 'portfolios';

const NET_WORTH_KINDS: readonly NetWorthRowType[] = ['accounts', 'loans', 'manualAssets', 'portfolios'];

export interface NetWorthSummary {
  /**
   * `portfolios` holds only the portfolios that add to the total (see `rows[].countedInAccountId`).
   * `manualAssets` is the manually valued assets (homes, vehicles) at their value today.
   */
  assets: { accounts: number; manualAssets: number; portfolios: number };
  currencyCode: string;
  /** False when any row was left out because it could not be valued in `currencyCode`. */
  isComplete: boolean;
  liabilities: { loans: number };
  /**
   * `id` is the account, portfolio, manual asset or loan key, so clients can match a row to its record. A
   * portfolio row with `countedInAccountId` is already inside that account's balance: it is shown
   * as a breakdown and adds nothing to the totals.
   */
  rows: { balance: number; countedInAccountId?: number; id?: number; name: string; sharePercent?: number; type: NetWorthRowType }[];
  /** The viewer can see an investment account no portfolio is linked to, and the household has an unlinked portfolio: ask whether they hold the same money. */
  suggestPortfolioLink: boolean;
  totalNetWorth: number;
  /**
   * The currencies of the accounts, loans and manual assets left out of the totals for want of an
   * exchange rate, sorted, so a client can name them. A partly valued portfolio has no single
   * currency to name.
   */
  unconvertedCurrencies: string[];
  /**
   * Rows left out of the totals because they could not be valued in `currencyCode`. An account or a
   * manual asset counts here when it cannot be converted: it adds nothing, and the summary is incomplete.
   */
  unsupportedCurrencies: { accounts: number; loans: number; manualAssets: number; portfolios: number };
}

interface NetWorthInputRow {
  balance: number;
  /** Portfolios only: the counted account whose balance already includes this portfolio. */
  countedInAccountId?: number;
  id?: number;
  name: string;
  /** Accounts only, under a member filter: the percentage of the account counted, when it is not all of it. */
  sharePercent?: number;
}

interface NetWorthSourceRow extends NetWorthInputRow {
  supportedCurrency?: boolean;
}

/** Which members' net worth to count (`member-attribution.ts`); absent: the household's. */
export interface NetWorthOptions {
  members?: MemberFilter;
}

type OwnerRef = null | undefined | { appuserKey: number };

/**
 * The part of the household's net worth a member filter keeps, from what the viewer already sees:
 * an account by its ownership shares when it has them, else by its attribution (its owner, or Shared
 * when joint; `account-ownership.ts`), a portfolio and a manual asset by their owner, and the
 * viewer's loans only when the viewer is one of the members asked for (another member's loans are
 * never the viewer's to see). An owner who has left the household counts as Shared. With no filter,
 * everything, so the household's figures do not depend on the shares at all.
 */
interface MemberSelection {
  /** The basis points of the account the filter keeps: 0 leaves it out, {@link WHOLE_SHARE} keeps all of it. */
  basisPoints: (account: Account) => number;
  loans: boolean;
  /** Whether the filter keeps what this member owns outright (a portfolio, a manual asset). */
  owner: (owner: OwnerRef) => boolean;
  /** The part of the account's value, in the viewer's currency, the filter keeps. */
  part: (account: Account, value: Money) => Money;
}

interface NetWorthSources {
  allAccounts: Account[];
  currencyCode: string;
  loans: Loan[];
  manualAssets: LoadedManualAsset[];
  portfolios: Portfolio[];
  selection: MemberSelection;
  tenantKey: AppuserTenant['tenantKey'];
}

export class NetWorthService {
  async getNetWorth(appuser: Appuser, options: NetWorthOptions & { timeZone?: string } = {}): Promise<NetWorthSummary> {
    const sources = await this.loadSources(appuser, options.members, 'current');
    return this.currentSummary(appuser, sources, options.timeZone);
  }

  private async currentSummary(appuser: Appuser, sources: NetWorthSources, timeZone?: string): Promise<NetWorthSummary> {
    const { allAccounts, currencyCode, manualAssets, selection, tenantKey } = sources;
    const asOf = new Date();
    const loanDate = loanToday(timeZone, asOf);
    const loans = sources.loans.filter((loan) => loan.openingBalanceDate <= loanDate);
    const scope = rateScope(resolveTenantKeyNumber(tenantKey));
    const [portfolioRows, loanBalances, loanRates] = await Promise.all([
      this.getPortfolioRows(appuser, tenantKey, sources.portfolios),
      loadLoanBalances(DI.em, loans, { throughDate: loanDate, timeZone }),
      loadRateTable(DI.em, loanRatePairs(loans, currencyCode), { from: loanDate, to: loanDate }, scope),
    ]);
    const unconvertedCurrencies = new Set<string>();
    let unconvertedLoans = 0;
    const loanRows = loans.flatMap((loan) => {
      const balance = loanBalanceIn(loan, currencyCode, loanDate, loanBalances, loanRates);
      if (balance == null) {
        unconvertedLoans += 1;
        unconvertedCurrencies.add(loan.currencyKey.code);
        return [];
      }
      return [{ balance, id: loan.loanKey, name: loan.name }];
    });

    // Each member keeps their own currency, and an account's stored user-currency balance is in its
    // owner's. Convert every account into the viewer's currency; one that cannot be converted is
    // left out and counted, never added in a foreign currency. A member's figure takes their part of
    // each account they hold a share of, split from the converted value so the parts add up exactly.
    const rates = await loadAccountRates(DI.em, allAccounts, currencyCode, asOf, scope);
    const accountRows: NetWorthInputRow[] = [];
    let unconvertedAccounts = 0;
    // The household's counted accounts, whoever's figure this is: a portfolio inside one adds nothing
    // to anyone, since the account's holders already carry it in their parts.
    const countedAccountKeys = new Set<number>();
    for (const account of allAccounts) {
      const value = accountBalanceIn(account, currencyCode, rates, asOf);
      if (value) countedAccountKeys.add(account.accountKey);
      const kept = selection.basisPoints(account);
      // Another member's account that holds a portfolio of this figure: with its balance unknown, the
      // portfolio is added here instead of in that member's part, so the figure is not whole.
      const holdsPortfolio = portfolioRows.some(({ link }) => portfolioCountedInAccount(link, new Set([account.accountKey])) != null);
      if (kept === 0 && (value || !holdsPortfolio)) continue;
      if (!value) {
        unconvertedAccounts += 1;
        if (account.currencyKey.code) unconvertedCurrencies.add(account.currencyKey.code);
        continue;
      }
      const balance = Money.toNumber(selection.part(account, Money.of(Money.toNumber(value), currencyCode)));
      accountRows.push({ balance, id: account.accountKey, name: accountNameOrNull(account.accountName) ?? 'Account', ...(kept < WHOLE_SHARE ? { sharePercent: kept / 100 } : {}) });
    }

    // A portfolio inside a counted account's balance is shown but not added (`portfolio-account-link.ts`).
    const portfolios: NetWorthSourceRow[] = portfolioRows.map(({ link, ...row }) => {
      const countedInAccountId = portfolioCountedInAccount(link, countedAccountKeys);
      return countedInAccountId == null ? row : { ...row, countedInAccountId };
    });

    // A manual asset counts at its value today, converted from its own currency at the latest
    // rate. One with no rate is left out and its currency reported, never added at face value.
    const assetRates = await loadAssetRates(DI.em, manualAssets, currencyCode, { from: asOf, to: asOf }, scope);
    const manualAssetRows: NetWorthInputRow[] = [];
    const unconvertedAssetCurrencies: string[] = [];
    for (const loaded of manualAssets) {
      const value = currentAssetValueFor(loaded, currencyCode, assetRates, asOf);
      if (!value) continue;
      if (value.valueInViewerCurrency == null) {
        unconvertedAssetCurrencies.push(value.currencyCode);
        continue;
      }
      manualAssetRows.push({ balance: value.valueInViewerCurrency, id: loaded.asset.manualAssetKey, name: loaded.asset.name });
    }

    const unsupportedCurrencies = {
      accounts: unconvertedAccounts,
      loans: unconvertedLoans,
      manualAssets: unconvertedAssetCurrencies.length,
      portfolios: portfolios.filter((portfolio) => !portfolio.supportedCurrency && portfolio.countedInAccountId == null).length,
    };

    return {
      ...buildNetWorthSummary({ accounts: accountRows, currencyCode, loans: loanRows, manualAssets: manualAssetRows, portfolios, unconvertedCurrencies: [...unconvertedCurrencies, ...unconvertedAssetCurrencies], unsupportedCurrencies }),
      suggestPortfolioLink: shouldSuggestPortfolioLink(allAccounts, portfolioRows.map((row) => row.link)),
    };
  }

  private async loadSources(appuser: Appuser, members: MemberFilter | undefined, period: 'current' | 'history'): Promise<NetWorthSources> {
    const currencyCode = await this.resolveCurrencyCode(appuser);
    const appuserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(appuser);
    if (!appuserTenant) {
      throw new Error("User doesn't have AppuserTenant");
    }
    const [allAccounts, allManualAssets, allLoans, allPortfolios] = await Promise.all([
      DI.em.find(
        Account,
        { deletedAt: undefined, tenantKey: appuserTenant.tenantKey },
        { orderBy: { createdAt: 'DESC' }, populate: [...ACCOUNT_BALANCE_POPULATE, 'accountTypeKey'] },
      ),
      // Carries the tenant and the privacy rule itself: the other member's private asset is never loaded.
      loadVisibleManualAssets(DI.em, { appuserKey: appuser.appuserKey, tenantKey: resolveTenantKeyNumber(appuserTenant.tenantKey) }),
      DI.em.find(
        Loan,
        { deletedAt: undefined, includeInNetWorth: true, ownerAppuserKey: appuser, tenantKey: appuserTenant.tenantKey, ...(period === 'current' ? { status: LoanStatus.ACTIVE } : {}) },
        { populate: ['currencyKey'] },
      ),
      DI.em.find(Portfolio, { deletedAt: undefined, tenantKey: appuserTenant.tenantKey }, {
        populate: period === 'history' ? ['portfolioOwnerAppuserKey.currencyKey'] : ['currencyKey'],
      }),
    ]);
    const tenantKey = appuserTenant.tenantKey;
    const selection = await memberSelection(resolveTenantKeyNumber(tenantKey), appuser.appuserKey, members, allAccounts);
    return {
      allAccounts,
      currencyCode,
      loans: selection.loans ? allLoans : [],
      manualAssets: allManualAssets.filter(({ asset }) => selection.owner(asset.ownerAppuserKey)),
      portfolios: allPortfolios.filter((portfolio) => selection.owner(portfolio.portfolioOwnerAppuserKey)),
      selection,
      tenantKey,
    };
  }

  /**
   * `startAtFirstItem` drops the points before the first account, portfolio, manual asset or loan
   * counted existed: before it every subtotal is a trivially complete zero, so a long range would
   * open on months of a net worth of nothing.
   *
   * With `timeZone`, the points are days of the viewer's calendar: today and `toDate` (an instant)
   * are read in it, and a point closes on the last of its day there. Without it every day is a UTC day.
   */
  async getNetWorthHistory(appuser: Appuser, options?: NetWorthOptions & { granularity?: NetWorthHistoryGranularity; months?: number; startAtFirstItem?: boolean; timeZone?: string; toDate?: Date }): Promise<NetWorthHistorySummary> {
    const sources = await this.loadSources(appuser, options?.members, 'history');
    const { allAccounts, currencyCode, loans, manualAssets, portfolios, selection, tenantKey } = sources;
    const months = clampHistoryMonths(options?.months);
    const calendar = historyCalendar(options?.timeZone);
    const today = calendar.dayOfInstant(new Date());
    const toDate = resolveHistoryToDate(options?.toDate && calendar.dayOfInstant(options.toDate), today);
    const basePoints = buildMonthlyHistoryPointDates(months, toDate);

    const accounts = allAccounts.filter((account) => selection.basisPoints(account) > 0);
    const allPointDates = await buildHistoryPointDates({ accounts, appuser, basePoints, manualAssets, tenantKey, toDate });
    // With nothing tracked at all, only the last point is left.
    const firstPoint = options?.startAtFirstItem ? startOfUtcDay(firstTrackedDate({ accounts, loans, manualAssets, portfolios }, calendar) ?? toDate) : undefined;
    // What was added this evening west of UTC is dated tomorrow in UTC, and counts today all the same.
    const pointDates = firstPoint ? allPointDates.filter((pointDate) => pointDate.getTime() >= firstPoint.getTime() || (options?.timeZone !== undefined && isCurrentHistoryPoint(pointDate, today))) : allPointDates;

    const historicalPoints = pointDates.filter((pointDate) => !isCurrentHistoryPoint(pointDate, today));
    const throughDate = endOfHistoryDay(historicalPoints.at(-1) ?? toDate);
    const historicalLoans = loans.filter((loan) => loan.openingBalanceDate <= throughDate);
    // Counted against the household's accounts, as `getNetWorth` does: a portfolio inside one is in
    // its holders' parts. Only these accounts' balances say whether that account is counted.
    const linkedKeys = new Set(portfolios.map((portfolio) => portfolio.linkedAccountKey?.accountKey));
    const valuedAccounts = allAccounts.filter((account) => selection.basisPoints(account) > 0 || linkedKeys.has(account.accountKey));
    const [prefetchedBalances, snapshotsByPoint, loanBalances] = await Promise.all([
      prefetchAccountBalancesByPoint(valuedAccounts, tenantKey, pointDates, calendar),
      loadPortfolioSnapshotsByPoint(portfolios, historicalPoints, resolveTenantKeyNumber(tenantKey)),
      // Every recorded event, not only those through the last point: a closed loan counts up to its
      // last one (`loanCountsOn`), which can fall after the window.
      loadLoanHistory(DI.em, historicalPoints.length > 0 ? historicalLoans : [], options?.timeZone),
    ]);
    // A running balance is in the account owner's currency and an opening balance in the
    // account's own; each is converted into the viewer's at the point's rate. A portfolio
    // snapshot is in its owner's currency, converted at the rate at the end of its own day.
    const snapshots = [...snapshotsByPoint.values()].flatMap((byPortfolio) => [...byPortfolio.values()]);
    const ratesFrom = minDate([pointDates[0] ?? toDate, ...snapshots.map((snapshot) => new Date(`${snapshot.date}T00:00:00.000Z`))]);
    const pairs = [...historyRatePairs(valuedAccounts, currencyCode), ...snapshotRatePairs(snapshots, currencyCode), ...manualAssetRatePairs(manualAssets, currencyCode), ...loanRatePairs(historicalLoans, currencyCode)];
    const rates = await loadRateTable(DI.em, pairs, { from: ratesFrom, to: nextUtcDay(toDate) }, rateScope(resolveTenantKeyNumber(tenantKey)));
    const toViewer = historyBalanceConverter(currencyCode, rates, calendar);

    // Today's point is the figure Home shows: `getNetWorth` values portfolios live, while
    // snapshots lag (yesterday's misses today's trades). Earlier points stay on snapshots.
    // Reuse the same visible sources, excluding closed and paid-off loans from the live figure.
    const currentSummary = pointDates.some((pointDate) => isCurrentHistoryPoint(pointDate, today))
      ? await this.currentSummary(appuser, { ...sources, loans: loans.filter((loan) => loan.status === LoanStatus.ACTIVE) }, options?.timeZone)
      : undefined;

    const recordedPoints = pointDates.map((pointDate): RecordedPoint<NetWorthHistoryPoint> => {
      const isCurrentPoint = isCurrentHistoryPoint(pointDate, today);
      const closes = prefetchedBalances.get(pointDate.getTime());
      const accountValues = accountValuesAt(relevantAccountsAt(valuedAccounts, pointDate, calendar), toViewer, pointDate, isCurrentPoint, closes);
      // A member's history takes their part of each converted balance, by today's shares at every point.
      const countedAccounts = [...accountValues].filter(([account]) => selection.basisPoints(account) > 0);
      const accountTotals = knownTotal(countedAccounts
        .map(([account, value]) => value == null ? null : Money.toNumber(selection.part(account, Money.of(value, currencyCode)))));
      if (isCurrentPoint && currentSummary) {
        return { isWholeAsRecorded: false, point: currentNetWorthHistoryPoint(currentSummary, formatUtcDate(pointDate), accountTotals.isComplete) };
      }
      const portfolioTotals = calculatePortfoliosHistoryTotal(portfolios, toViewer, pointDate, snapshotsByPoint.get(pointDate.getTime()) ?? new Map(), accountValues);
      const manualAssetTotals = calculateManualAssetsHistoryTotal(manualAssets, currencyCode, rates, pointDate);
      const loanTotals = calculateLoansHistoryTotal(historicalLoans, currencyCode, pointDate, loanBalances, rates);
      const totals: Record<NetWorthRowType, KnownTotal> = { accounts: accountTotals, loans: loanTotals, manualAssets: manualAssetTotals, portfolios: portfolioTotals };
      const kinds = Object.values(totals);
      // Keep the recorded close when an evening payment is missing, but flag the gap.
      const isComplete = kinds.every((kind) => kind.isComplete)
        && countedAccounts.every(([account]) => closes?.get(account.accountKey)?.evening !== null);

      const point = {
        accountsTotal: accountTotals.total,
        date: formatUtcDate(pointDate),
        isComplete,
        loansTotal: loanTotals.total,
        manualAssetsTotal: manualAssetTotals.total,
        portfoliosTotal: portfolioTotals.total,
        totalNetWorth: isComplete || portfolioTotals.hasRecordedZero || kinds.some((kind) => kind.hasKnown)
          ? subtractMoney(sumMoney([accountTotals.total, portfolioTotals.total, manualAssetTotals.total]), loanTotals.total ?? 0)
          : null,
        uncounted: NET_WORTH_KINDS.filter((kind) => totals[kind].isEmpty),
      };
      const isWholeAsRecorded = portfolioTotals.isCompleteAsRecorded && kinds.every((kind) => kind === portfolioTotals || kind.isComplete);
      return { isWholeAsRecorded, point };
    });
    const pointSummaries = markRecordedMonths(recordedPoints);

    return { currencyCode, granularity: 'monthly', points: pointSummaries, readiness: calculateHistoryReadiness(pointSummaries) };
  }

  private async getPortfolioRows(appuser: Appuser, tenantKey: AppuserTenant['tenantKey'], portfolios: Portfolio[]) {
    // Each portfolio at its current value, the figure the portfolio screens show
    // (`valuePortfolioHoldings`), not the latest daily snapshot, which misses today's trades.
    // The holdings reads carry the explicit tenant predicate their raw SQL needs.
    const values = await portfolioHoldingsService.getPortfolioValues(
      appuser,
      portfolios.map((portfolio) => portfolio.portfolioKey),
      resolveTenantKeyNumber(tenantKey),
    );

    // A holding with no price or exchange rate leaves the value partial: it still counts what
    // could be valued, and `supportedCurrency: false` reports the total as incomplete.
    return portfolios.map((portfolio) => {
      const value = values.get(portfolio.portfolioKey) ?? { isComplete: true, value: 0 };
      const link: PortfolioLinkFields = { accountBalanceMode: portfolio.accountBalanceMode, linkedAccountKey: portfolio.linkedAccountKey };
      return { balance: value.value, id: portfolio.portfolioKey, link, name: portfolio.name, supportedCurrency: value.isComplete };
    });
  }

  private async resolveCurrencyCode(appuser: Appuser): Promise<string> {
    await DI.em.populate(appuser, ['currencyKey']);
    const currencyCode = appuser.currencyKey.code;
    if (!currencyCode) throw new Error('Appuser currency relation did not resolve to a currency code');
    return currencyCode;
  }

}

export function buildMonthlyHistoryPointDates(months: number, toDate: Date): Date[] {
  const pointDates: Date[] = [];
  const current = startOfUtcDay(toDate);
  for (let offset = months - 1; offset >= 1; offset -= 1) {
    pointDates.push(endOfUtcMonth(addUtcMonths(current, -offset)));
  }
  pointDates.push(current);
  return pointDates;
}

export function buildNetWorthSummaryFromSourceRows(input: {
  accounts: NetWorthInputRow[];
  currencyCode: string;
  loans: (NetWorthSourceRow & { includeInNetWorth?: boolean })[];
  /** Manually valued assets, already in `currencyCode`. */
  manualAssets?: NetWorthInputRow[];
  portfolios: NetWorthSourceRow[];
}): Omit<NetWorthSummary, 'suggestPortfolioLink'> {
  const unsupportedCurrencies = {
    accounts: 0,
    loans: input.loans.filter((loan) => loan.includeInNetWorth !== false && !(loan.supportedCurrency ?? true)).length,
    manualAssets: 0,
    portfolios: input.portfolios.filter((portfolio) => !(portfolio.supportedCurrency ?? true)).length,
  };

  return buildNetWorthSummary({
    accounts: input.accounts,
    currencyCode: input.currencyCode,
    loans: input.loans
      .filter((loan) => loan.includeInNetWorth !== false && (loan.supportedCurrency ?? true))
      .map(({ supportedCurrency: _supportedCurrency, ...loan }) => loan),
    manualAssets: input.manualAssets,
    portfolios: input.portfolios.map(({ supportedCurrency: _supportedCurrency, ...portfolio }) => portfolio),
    unsupportedCurrencies,
  });
}

export function calculateHistoryReadiness(points: Pick<NetWorthHistoryPoint, 'totalNetWorth'>[]): NetWorthHistoryReadiness {
  const completeCount = points.filter((point) => point.totalNetWorth != null).length;
  if (completeCount >= 2) return 'ready';
  if (completeCount === 1) return 'insufficient_history';
  return 'empty';
}

/**
 * The most months a history covers: every calendar month the longest report range ("All time",
 * `MAX_REPORT_RANGE_DAYS`) can touch. The `/net-worth/history` route caps its own `months` lower.
 */
export const MAX_HISTORY_MONTHS = Math.ceil(MAX_REPORT_RANGE_DAYS / 28) + 1;

export function clampHistoryMonths(months?: number): number {
  return clamp(months ?? 6, 2, MAX_HISTORY_MONTHS);
}

async function memberSelection(tenantKey: number, viewerAppuserKey: number, members: MemberFilter | undefined, accounts: readonly Account[]): Promise<MemberSelection> {
  if (!members) return { basisPoints: () => WHOLE_SHARE, loans: true, owner: () => true, part: (_account, value) => value };
  const [activeMembers, ownership] = await Promise.all([
    loadActiveMembers(DI.em, tenantKey),
    loadAccountOwnership(DI.em, tenantKey, accounts.map((account) => account.accountKey)),
  ]);
  const active = new Set(activeMembers.keys());
  const parts = new Map<number, OwnershipParts>();
  const partsOf = (account: Account): OwnershipParts => {
    let found = parts.get(account.accountKey);
    if (!found) {
      found = ownershipPartsOf({ isJoint: account.isJoint, ownerAppuserKey: (account.accountOwnerAppuserKey as OwnerRef)?.appuserKey }, ownership.get(account.accountKey) ?? [], active);
      parts.set(account.accountKey, found);
    }
    return found;
  };
  return {
    basisPoints: (account) => basisPointsMatching(partsOf(account), members),
    loans: members.appuserKeys.includes(viewerAppuserKey),
    owner: (owner) => matchesMemberFilter(accountAttributionOf({ isJoint: false, ownerAppuserKey: owner?.appuserKey }, active), members),
    part: (account, value) => memberPartOf(value, partsOf(account), members),
  };
}

/**
 * The history point for today, taken from the live net worth summary so the trend's latest
 * value and Home agree to the cent. A missing account balance, an unpriced holding, a manual asset
 * with no exchange rate or a loan in another currency marks the point incomplete, and the totals
 * count the rest. With nothing valued at all there is no net worth to draw, as at an earlier point.
 */
export function currentNetWorthHistoryPoint(summary: NetWorthSummary, date: string, accountsComplete = true): NetWorthHistoryPoint {
  const isComplete = accountsComplete
    && summary.unsupportedCurrencies.accounts === 0
    && summary.unsupportedCurrencies.loans === 0
    && summary.unsupportedCurrencies.manualAssets === 0
    && summary.unsupportedCurrencies.portfolios === 0;
  const totals = knownSummaryTotals(summary);
  return {
    accountsTotal: totals.accounts,
    date,
    isComplete,
    loansTotal: totals.loans,
    manualAssetsTotal: totals.manualAssets,
    portfoliosTotal: totals.portfolios,
    totalNetWorth: isComplete || hasKnownValue(summary) ? summary.totalNetWorth : null,
    uncounted: NET_WORTH_KINDS.filter((kind) => totals[kind] !== null && !summary.rows.some((row) => row.type === kind && row.countedInAccountId == null)),
  };
}

export function isCurrentHistoryPoint(pointDate: Date, today: Date): boolean {
  return startOfUtcDay(pointDate).getTime() === startOfUtcDay(today).getTime();
}

export function mergeHistoryPointDates(basePoints: Date[], transactionDates: Date[]): Date[] {
  const pointMap = new Map<string, Date>();
  for (const date of [...basePoints, ...transactionDates]) pointMap.set(startOfUtcDay(date).toISOString(), startOfUtcDay(date));
  return [...pointMap.values()].sort((a, b) => a.getTime() - b.getTime());
}

export function resolveAccountHistoryTotal(accounts: NetWorthHistoryAccountLike[], pointDate: Date, isCurrentPoint = false): { complete: boolean; total: null | number } {
  let total = 0;
  for (const account of accounts) {
    if (account.createdAt != null && pointDate.getTime() < startOfUtcDay(account.createdAt).getTime()) continue;
    if (isCurrentPoint) {
      if (account.appuserCurrencyBalance == null) return { complete: false, total: null };
      total = addMoney(total, account.appuserCurrencyBalance);
      continue;
    }
    const eligible = account.transactionDate != null && account.transactionDate.getTime() < nextUtcDay(pointDate).getTime();
    if (!eligible) return { complete: false, total: null };
    if (account.appuserCurrencyBalance == null) return { complete: false, total: null };
    total = addMoney(total, account.appuserCurrencyBalance);
  }
  return { complete: true, total };
}

export function resolveHistoryToDate(requestedDate: Date | undefined, now: Date): Date {
  const today = startOfUtcDay(now);
  if (!requestedDate) return today;
  const requested = startOfUtcDay(requestedDate);
  return requested.getTime() > today.getTime() ? today : requested;
}

export function resolveLoanHistoryTotal(loans: { adjustments?: NetWorthHistoryLoanLike[]; currencyCode: string; openingBalanceDate: Date; openingPrincipalBalance: number; repayments?: NetWorthHistoryLoanLike[] }[], currencyCode: string, pointDate: Date): { complete: boolean; total: null | number } {
  let total = 0;
  const asOfDate = endOfHistoryDay(pointDate);
  for (const loan of loans) {
    if (loan.openingBalanceDate > asOfDate) continue;
    if (loan.currencyCode !== currencyCode) return { complete: false, total: null };
    total = addMoney(total, calculateOutstandingPrincipalWithAdjustments({
      adjustments: (loan.adjustments ?? []).filter((item) => item.effectiveDate == null || item.effectiveDate.getTime() <= asOfDate.getTime()).map((item) => ({ amount: item.amount, effectiveDate: item.effectiveDate, type: 'PRINCIPAL_INCREASE' })),
      asOfDate,
      openingBalanceDate: loan.openingBalanceDate,
      openingPrincipalBalance: loan.openingPrincipalBalance,
      principalRepayments: (loan.repayments ?? []).filter((item) => item.effectiveDate == null || item.effectiveDate.getTime() <= asOfDate.getTime()).map((item) => ({ amount: item.amount, effectiveDate: item.effectiveDate })),
    }));
  }
  return { complete: true, total };
}

export function resolvePortfolioHistoryTotal(portfolios: { snapshots: NetWorthHistoryPortfolioSnapshotLike[] }[], pointDate: Date): { complete: boolean; total: null | number } {
  let total = 0;
  for (const portfolio of portfolios) {
    const createdAt = portfolio.snapshots[0]?.createdAt;
    if (createdAt != null && pointDate.getTime() < startOfUtcDay(createdAt).getTime()) continue;
    const snapshot = portfolio.snapshots
      .filter((item) => item.snapshotDate.getTime() <= pointDate.getTime() && item.appuserCurrencyTotalValue != null)
      .sort((a, b) => b.snapshotDate.getTime() - a.snapshotDate.getTime() || b.portfolioSnapshotKey - a.portfolioSnapshotKey)[0];
    if (!snapshot) return { complete: false, total: null };
    total = addMoney(total, snapshot.appuserCurrencyTotalValue);
  }
  return { complete: true, total };
}

function addUtcMonths(date: Date, months: number) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)); }

async function buildHistoryPointDates(input: { accounts: Account[]; appuser: Appuser; basePoints: Date[]; manualAssets: LoadedManualAsset[]; tenantKey: AppuserTenant['tenantKey']; toDate: Date }): Promise<Date[]> {
  const windowStart = startOfUtcDay(addUtcMonths(input.toDate, -5));
  const windowEnd = nextUtcDay(input.toDate);
  // A valuation moves net worth on its own day, so that day is a point, like a transaction's.
  const valuationDates = input.manualAssets
    .flatMap((loaded) => loaded.valuations.map((valuation) => new Date(valuation.valuationDate)))
    .filter((date) => date.getTime() >= windowStart.getTime() && date.getTime() < windowEnd.getTime());
  if (input.accounts.length === 0) return mergeHistoryPointDates(input.basePoints, valuationDates);

  // An EXPIRED row never moved money: a balance left on one is no balance, and its date is no point.
  // Only the distinct UTC dates enter the timeline. Keep the ORM's household, private-account
  // and hidden filters without loading a managed transaction for every entry on those days.
  const dates = DI.em.createQueryBuilder(Transaction, 't')
    .select(raw("distinct (t.transaction_date at time zone 'UTC')::date as day"))
    .where(excludeExpired({
      accountKey: { $in: input.accounts },
      appuserCurrencyBalance: { $ne: null },
      deletedAt: undefined,
      tenantKey: input.tenantKey,
      transactionDate: { $gte: windowStart, $lt: windowEnd },
    }));
  await dates.applyFilters();
  const transactionDates = await dates.execute<{ day: string }[]>('all', false);
  return mergeHistoryPointDates(input.basePoints, [...valuationDates, ...transactionDates.map(({ day }) => new Date(day))]);
}

function buildNetWorthSummary(input: {
  accounts: NetWorthInputRow[];
  currencyCode: string;
  loans: NetWorthInputRow[];
  manualAssets?: NetWorthInputRow[];
  portfolios: NetWorthInputRow[];
  unconvertedCurrencies?: string[];
  unsupportedCurrencies?: { accounts?: number; loans?: number; manualAssets?: number; portfolios?: number };
}): Omit<NetWorthSummary, 'suggestPortfolioLink'> {
  // Every row reaching here is already in the viewer's currency.
  const inViewerCurrency = (rows: NetWorthInputRow[]) => Money.toNumber(Money.sum(rows.map((row) => Money.of(row.balance, input.currencyCode)), input.currencyCode));
  const assetsAccounts = inViewerCurrency(input.accounts);
  const assetsPortfolios = inViewerCurrency(input.portfolios.filter((portfolio) => portfolio.countedInAccountId == null));
  const manualAssets = input.manualAssets ?? [];
  const assetsManual = inViewerCurrency(manualAssets);
  const liabilitiesLoans = inViewerCurrency(input.loans);

  const unsupportedCurrencies = {
    accounts: input.unsupportedCurrencies?.accounts ?? 0,
    loans: input.unsupportedCurrencies?.loans ?? 0,
    manualAssets: input.unsupportedCurrencies?.manualAssets ?? 0,
    portfolios: input.unsupportedCurrencies?.portfolios ?? 0,
  };

  return {
    assets: { accounts: assetsAccounts, manualAssets: assetsManual, portfolios: assetsPortfolios },
    currencyCode: input.currencyCode,
    isComplete: unsupportedCurrencies.accounts === 0 && unsupportedCurrencies.loans === 0 && unsupportedCurrencies.manualAssets === 0 && unsupportedCurrencies.portfolios === 0,
    liabilities: { loans: liabilitiesLoans },
    rows: [
      ...input.accounts.map((account) => ({ ...account, type: 'accounts' as const })),
      ...input.portfolios.map((portfolio) => ({ ...portfolio, type: 'portfolios' as const })),
      ...manualAssets.map((asset) => ({ ...asset, type: 'manualAssets' as const })),
      ...input.loans.map((loan) => ({ ...loan, balance: -loan.balance, type: 'loans' as const })),
    ],
    totalNetWorth: subtractMoney(sumMoney([assetsAccounts, assetsPortfolios, assetsManual]), liabilitiesLoans),
    unconvertedCurrencies: [...new Set(input.unconvertedCurrencies ?? [])].sort(),
    unsupportedCurrencies,
  };
}

/** What is known at one point of one kind of item: the accounts, portfolios, manual assets or loans. */
interface KnownTotal {
  /** Whether any item counted has a known value. */
  hasKnown: boolean;
  /** Whether every item counted has one. */
  isComplete: boolean;
  /** Whether there is nothing to count. */
  isEmpty: boolean;
  /** The known values added up: zero when nothing counts, null when something does and none is known. */
  total: null | number;
}

/** `values` holds one entry for each item counted, null where it has no known value. */
function knownTotal(values: (null | number)[]): KnownTotal {
  const known = values.filter((value) => value != null);
  const isComplete = known.length === values.length;
  return { hasKnown: known.length > 0, isComplete, isEmpty: values.length === 0, total: isComplete || known.length > 0 ? sumMoney(known) : null };
}

/** Where an account closes: its newest balance, or without one the evening's amounts to add to its opening balance. */
interface AccountClose {
  balance: null | number;
  /** Null when the evening cannot be reconstructed, zero when nothing needs adding. */
  evening: null | number;
}

/**
 * The value at one point of each account that counts at it, in the viewer's currency. Each is worth its
 * newest balance-carrying row on or before the point (`rowBalances`); an account with no such row is worth its
 * opening balance, with the evening amounts no balance holds ({@link prefetchAccountBalancesByPoint}), once the point reaches the date it was recorded. One with neither, or whose balance
 * cannot be converted at the point's rate, is null: never added at face value.
 */
function accountValuesAt(accounts: Account[], toViewer: HistoryBalanceConverter, pointDate: Date, isCurrentPoint: boolean, rowBalances?: Map<number, AccountClose>): Map<Account, null | number> {
  return new Map(accounts.map((account) => {
    if (isCurrentPoint) return [account, toViewer.runningBalance(account, account.appuserCurrencyBalance, pointDate)];
    const close = rowBalances?.get(account.accountKey);
    if (close?.balance != null) return [account, toViewer.runningBalance(account, close.balance, pointDate)];
    const opening = toViewer.openingBalance(account, pointDate);
    if (opening == null || !close?.evening) return [account, opening];
    const evening = toViewer.runningBalance(account, close.evening, pointDate);
    // Not convertible, as on an account whose owner was deleted: the opening balance stands alone.
    return [account, evening == null ? opening : big(opening).plus(evening).toNumber()];
  }));
}

/** Converts an account's balances or a portfolio's snapshot at a history point into the viewer's currency; null when it cannot. */
interface HistoryBalanceConverter {
  /** The opening balance, in the account's own currency; null before it was recorded or without one. */
  openingBalance(account: Account, pointDate: Date): null | number;
  /** A portfolio snapshot, in the currency it was stored in, at the rate at the end of its own day (see `historyInViewerCurrency`). */
  portfolioSnapshot(snapshot: PortfolioSnapshotValue): null | number;
  /** A running balance, in the account owner's currency. */
  runningBalance(account: Account, balance: null | number | undefined, pointDate: Date): null | number;
}

/**
 * Whether the history counts a loan on a day. An active loan counts from its opening on. A closed or
 * paid-off one has no date it closed, so it counts from its opening through the day of its last
 * recorded repayment or adjustment, and nothing after; with nothing recorded, nothing at all.
 * `loanBalances` holds every recorded event, not only those through the day.
 */
export function loanCountsOn(loan: Loan, day: Date, loanBalances: LoanBalances): boolean {
  if (loan.openingBalanceDate > endOfHistoryDay(day)) return false;
  if (loan.status === LoanStatus.ACTIVE) return true;
  const lastEvent = loanBalances.lastRecordedEventDate(loan);
  return lastEvent != null && startOfUtcDay(day).getTime() <= lastEvent.getTime();
}

/**
 * The loans' total at one point ({@link loanCountsOn}), each converted at the rate in force on its
 * day. One with no rate is left out and the point incomplete.
 */
function calculateLoansHistoryTotal(loans: Loan[], currencyCode: string, pointDate: Date, loanBalances: LoanBalances, rates: RateTable): KnownTotal {
  const asOfDate = endOfHistoryDay(pointDate);
  return knownTotal(loans.filter((loan) => loanCountsOn(loan, pointDate, loanBalances)).map((loan) => loanBalanceIn(loan, currencyCode, asOfDate, loanBalances, rates)));
}

function loanBalanceIn(loan: Loan, currencyCode: string, asOfDate: Date, loanBalances: LoanBalances, rates: RateTable): null | number {
  const principal = loanBalances.outstandingPrincipal(loan, asOfDate);
  if (principal === 0) return 0;
  const from = loan.currencyKey.code;
  const rate = rates.rateOn(from, currencyCode, asOfDate);
  return rate == null ? null : Money.toNumber(Money.convert(Money.of(principal, from), { rate, to: currencyCode }));
}

function loanRatePairs(loans: Loan[], currencyCode: string): CurrencyPair[] {
  return loans.map((loan) => ({ from: loan.currencyKey.code, to: currencyCode }));
}

/**
 * The manual assets' total at one point: each asset at its latest valuation on or before the
 * point (grown by its rule, if it has one), converted at the rate in force at the close of the
 * point's day. An asset with no valuation yet, or archived by then, adds nothing. One that cannot
 * be converted is left out and the point incomplete, never added at face value.
 */
function calculateManualAssetsHistoryTotal(manualAssets: LoadedManualAsset[], viewerCurrency: string, rates: RateTable, pointDate: Date): KnownTotal {
  const rateDate = new Date(nextUtcDay(pointDate).getTime() - 1);
  return knownTotal(manualAssets.flatMap((loaded) => {
    const value = assetValueFor(loaded, viewerCurrency, rates, { rateDate, valueDate: pointDate });
    return value ? [value.valueInViewerCurrency ?? null] : [];
  }));
}

/**
 * The portfolios' total at one point: each portfolio at its latest snapshot on or before the point,
 * converted into the viewer's currency. A portfolio with no snapshot yet, or whose snapshot has no
 * value or cannot be converted, is left out and the point incomplete, never added at face value.
 *
 * A portfolio inside an account counts in that account's balance. While the balance is not known it
 * counts on its own, or it would be in neither, and the point is incomplete: the account can be another
 * member's, whose part the portfolio moves to once the balance is known. `accountValues` holds only
 * accounts the viewer can see, so the mark says nothing of a hidden one.
 *
 * A partly priced snapshot counts at its value, and the point is incomplete. `hasRecordedZero` says that a
 * portfolio left out is recorded at zero ({@link HistorySnapshot}), and `isCompleteAsRecorded` that nothing
 * is missing but what those two kinds leave out.
 */
function calculatePortfoliosHistoryTotal(portfolios: Portfolio[], toViewer: HistoryBalanceConverter, pointDate: Date, latestByPortfolio: Map<number, HistorySnapshot>, accountValues: ReadonlyMap<Account, null | number>): KnownTotal & { hasRecordedZero: boolean; isCompleteAsRecorded: boolean } {
  const accountKeys = (isKnown: boolean) => new Set([...accountValues].filter(([, value]) => (value != null) === isKnown).map(([account]) => account.accountKey));
  const [countedAccountKeys, unknownAccountKeys] = [accountKeys(true), accountKeys(false)];
  const relevantPortfolios = portfolios.filter((portfolio) => pointDate.getTime() >= startOfUtcDay(portfolio.createdAt).getTime()
    && portfolioCountedInAccount(portfolio, countedAccountKeys) == null);
  const snapshots = relevantPortfolios.map((portfolio) => latestByPortfolio.get(portfolio.portfolioKey));
  const recorded = snapshots.map((snapshot) => snapshot ? toViewer.portfolioSnapshot(snapshot) : null);
  const totals = knownTotal(recorded.map((value, index) => snapshots[index]?.isRecordedZero ? null : value));
  const areAccountsKnown = relevantPortfolios.every((portfolio) => portfolioCountedInAccount(portfolio, unknownAccountKeys) == null);
  return {
    ...totals,
    hasRecordedZero: snapshots.some((snapshot) => snapshot?.isRecordedZero),
    isComplete: totals.isComplete && areAccountsKnown && !snapshots.some((snapshot) => snapshot?.isPartlyPriced),
    isCompleteAsRecorded: recorded.every((value) => value != null) && areAccountsKnown,
  };
}

function clamp(value: number, min: number, max: number) { return Math.min(max, Math.max(min, value)); }
function endOfUtcMonth(date: Date) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)); }

/** When the first of these began to count in the history: an account or portfolio from when it was added, a manual asset from its first valuation, a loan from its opening. */
function firstTrackedDate(items: { accounts: Account[]; loans: Loan[]; manualAssets: LoadedManualAsset[]; portfolios: Portfolio[] }, calendar: HistoryCalendar): Date | undefined {
  const dates = [
    ...items.accounts.map((account) => calendar.dayOfRecord(account.createdAt)),
    ...items.portfolios.map((portfolio) => portfolio.createdAt),
    ...items.manualAssets.flatMap((loaded) => loaded.valuations.map((valuation) => new Date(valuation.valuationDate))),
    ...items.loans.map((loan) => loan.openingBalanceDate),
  ];
  return dates.length === 0 ? undefined : minDate(dates);
}

/**
 * Whose days the history's points are. A day is written as its UTC midnight whichever calendar it
 * belongs to, so the points stay plain dates.
 */
interface HistoryCalendar {
  /** The first instant after the day. */
  closeOf(day: Date): Date;
  dayOfInstant(instant: Date): Date;
  /** The day of a stored date, which at exactly UTC midnight is a date with no time (`transaction-date-range.ts`). */
  dayOfRecord(date: Date): Date;
}

function formatUtcDate(date: Date) { return date.toISOString().slice(0, 10); }

function historyBalanceConverter(viewerCurrency: string, rates: RateTable, calendar: HistoryCalendar): HistoryBalanceConverter {
  // The rate in force at the close of the point's day.
  const closeOf = (pointDate: Date) => new Date(nextUtcDay(pointDate).getTime() - 1);
  const convert = (amount: number, from: string | undefined, pointDate: Date): null | number => {
    if (!from) return null;
    const rate = rates.rateOn(from, viewerCurrency, closeOf(pointDate));
    if (rate == null) return null;
    return Money.toNumber(Money.convert(Money.of(amount, from), { rate, to: viewerCurrency }));
  };
  return {
    openingBalance: (account, pointDate) => {
      if (account.openingBalance == null || account.openingBalanceDate == null) return null;
      if (pointDate.getTime() < calendar.dayOfRecord(account.openingBalanceDate).getTime()) return null;
      return convert(account.openingBalance, account.currencyKey.code, pointDate);
    },
    portfolioSnapshot: (snapshot) => snapshotInViewerCurrency(snapshot, viewerCurrency, rates),
    runningBalance: (account, balance, pointDate) => {
      if (balance == null) return null;
      return convert(balance, account.accountOwnerAppuserKey?.currencyKey.code, pointDate);
    },
  };
}

function historyCalendar(timeZone: string | undefined): HistoryCalendar {
  if (timeZone === undefined) return { closeOf: nextUtcDay, dayOfInstant: startOfUtcDay, dayOfRecord: startOfUtcDay };
  // Creation and opening dates recur at every point. Keep the conversions local to this viewer's calendar.
  const recordedDays = new Map<number, Date>();
  const midnight = (day: string) => new Date(`${day}T00:00:00.000Z`);
  return {
    closeOf: (day) => fromZonedTime(`${formatUtcDate(nextUtcDay(day))}T00:00:00`, timeZone),
    dayOfInstant: (instant) => midnight(formatInTimeZone(instant, timeZone, 'yyyy-MM-dd')),
    dayOfRecord(date) {
      const key = date.getTime();
      const known = recordedDays.get(key);
      if (known) return known;
      const day = midnight(transactionCalendarDay(date, timeZone));
      recordedDays.set(key, day);
      return day;
    },
  };
}

/** The currency pairs the history converts through: owners' running balances and accounts' opening balances. */
function historyRatePairs(accounts: Account[], viewerCurrency: string): CurrencyPair[] {
  const pairs: CurrencyPair[] = [];
  for (const account of accounts) {
    const ownerCurrency = account.accountOwnerAppuserKey?.currencyKey.code;
    if (ownerCurrency) pairs.push({ from: ownerCurrency, to: viewerCurrency });
    const accountCurrency = account.currencyKey.code;
    if (account.openingBalance != null && accountCurrency) pairs.push({ from: accountCurrency, to: viewerCurrency });
  }
  return pairs;
}

/** A snapshot as the history reads it. */
interface HistorySnapshot extends PortfolioSnapshotValue {
  /** Its value leaves out a holding with no price or exchange rate. */
  isPartlyPriced: boolean;
  /** Stored at zero for want of a price: its value is unknown, and the stored zero stands in the net worth. */
  isRecordedZero?: boolean;
}

/**
 * Each portfolio's latest snapshot on or before each point, keyed by point time
 * then portfolio key, in the currency it was stored in. Snapshots are read once for every point.
 *
 * Versions before 1.38 stored zero for holdings that never had a price. A zero before any day with a
 * worth may be one: the trades and prices tell it from an empty or sold-out portfolio's and from a
 * holding priced at zero.
 */
function endOfHistoryDay(date: Date) { return new Date(nextUtcDay(date).getTime() - 1); }

async function loadPortfolioSnapshotsByPoint(portfolios: Portfolio[], pointDates: Date[], tenantKey: number): Promise<Map<number, Map<number, HistorySnapshot>>> {
  const byPoint = new Map<number, Map<number, HistorySnapshot>>();
  if (portfolios.length === 0 || pointDates.length === 0) return byPoint;
  const ownerCurrency = new Map(portfolios.map((portfolio) => [portfolio.portfolioKey, portfolio.portfolioOwnerAppuserKey.currencyKey.code]));
  // The latest snapshot on or before each point, using (portfolio_key, snapshot_date).
  // Keep the snapshot's own day for conversion and keep unpriced rows: an unknown close
  // supersedes any older price. A zero needs checking only before the first nonzero value,
  // even when that value falls between points or before this history window.
  const { rows } = await sql<{
    currency: string;
    day: string;
    is_partly_priced: boolean | null;
    owner_currency: null | string;
    owner_value: null | number;
    portfolio_key: number;
    suspect: boolean;
    value: null | number;
  }>`
    select distinct p.portfolio_key, s.snapshot_date as day, s.total_value as value,
           s.appuser_currency_total_value as owner_value, s.is_partly_priced,
           c.code as currency, oc.code as owner_currency,
           coalesce(s.appuser_currency_total_value, s.total_value) = 0 and not exists (
             select 1 from portfolio_snapshot older
             where older.portfolio_key = p.portfolio_key and older.deleted_at is null
               and older.snapshot_date < s.snapshot_date
               and coalesce(older.appuser_currency_total_value, older.total_value) <> 0
           ) as suspect
    from portfolio p
    cross join unnest(${pointDates.map(formatUtcDate)}::date[]) as point(day)
    cross join lateral (
      select snapshot_date, total_value, appuser_currency_total_value, is_partly_priced, currency_key, appuser_currency_key
      from portfolio_snapshot
      where portfolio_key = p.portfolio_key and deleted_at is null and snapshot_date <= point.day
      order by snapshot_date desc limit 1
    ) s
    join currency c on c.currency_key = s.currency_key
    left join currency oc on oc.currency_key = s.appuser_currency_key
    where p.tenant_key = ${tenantKey} and p.portfolio_key = any(${[...ownerCurrency.keys()]}::int[])
    order by day`.execute(sqlQuery(DI.em));
  const snapshots = rows.map((row) => {
    const portfolioKey = row.portfolio_key;
    const stored = storedSnapshotValue({
      appuserCurrencyKey: { code: row.owner_currency },
      appuserCurrencyTotalValue: row.owner_value,
      currencyKey: { code: row.currency },
      snapshotDate: row.day,
      totalValue: row.value,
    }, ownerCurrency.get(portfolioKey));
    const value: HistorySnapshot = { ...stored, isPartlyPriced: row.is_partly_priced ?? false };
    return { isSuspect: row.suspect && value.currencyCode !== null, portfolioKey, time: new Date(row.day).getTime(), value };
  });

  // One sweep: points and snapshots both run oldest first, each point keeping the newest so far.
  const latest = new Map<number, HistorySnapshot>();
  const suspects = new Map<Portfolio, Set<HistorySnapshot>>();
  const isSuspect = new Set(snapshots.filter((snapshot) => snapshot.isSuspect).map((snapshot) => snapshot.value));
  let next = 0;
  for (const pointDate of pointDates.toSorted((a, b) => a.getTime() - b.getTime())) {
    const cutoff = nextUtcDay(pointDate).getTime();
    for (let snapshot = snapshots[next]; snapshot && snapshot.time < cutoff; snapshot = snapshots[++next]) latest.set(snapshot.portfolioKey, snapshot.value);
    byPoint.set(pointDate.getTime(), new Map(latest));
    for (const portfolio of portfolios) {
      const value = latest.get(portfolio.portfolioKey);
      if (value && isSuspect.has(value)) suspects.set(portfolio, (suspects.get(portfolio) ?? new Set()).add(value));
    }
  }

  const unknownDays = await portfolioSnapshotService.daysWithoutKnownZero(new Map([...suspects].map(([portfolio, values]) => [portfolio, [...values].map((value) => value.date)])));
  for (const [{ portfolioKey }, values] of suspects) {
    for (const value of values) value.isRecordedZero = unknownDays.get(portfolioKey)?.has(value.date);
  }
  return byPoint;
}

function minDate(dates: Date[]): Date { return new Date(Math.min(...dates.map((date) => date.getTime()))); }

function nextUtcDay(date: Date) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)); }

/**
 * Per-(point, account) closing balance for every history point, in ONE query.
 *
 * `buildHistoryPointDates` expands the point list with every distinct transaction date in the
 * last six months, so an active user produces ~170 points. An unbounded, fully-hydrated
 * `find(Transaction)` per point — purely to pick the newest row per account — would be ~170
 * unbounded scans issued concurrently against a default pool of 10, hydrating millions of
 * objects into one identity map.
 *
 * A `LEFT JOIN LATERAL ... LIMIT 1` per (point, account) pair asks the database for exactly
 * the row the code actually wanted. It is served by `transaction_account_date_active_idx`
 * (`account_key, transaction_date DESC, transaction_key DESC` WHERE `deleted_at IS NULL`).
 *
 * A point closes at the end of its day on the viewer's calendar. West of UTC that is after the next
 * day's bookings, which are stored at its UTC midnight, so the running balance of an evening entry
 * includes them: their amounts (`CHAIN_AMOUNT_SQL`) come off it, as the balance charts leave them out
 * (`balance-series.service.ts`). When one of those amounts is not known, the evening's balances are
 * not either: the account closes on its newest balance before them plus the evening's own amounts,
 * or on that balance alone, marked incomplete, when one of these is not known as well.
 * An entry the bank's balance may not have yet has no part in any of it (`bank-wait.ts`).
 * Even without a next-day booking, an evening amount missing after the last usable running
 * balance leaves the point incomplete. An amount already covered by that balance does not.
 *
 * Returns `Map<pointDateMs, Map<accountKey, close>>`. A null balance means the account had no
 * balance-carrying row at that point; the caller then falls back to its opening balance, plus those
 * evening amounts.
 */
async function prefetchAccountBalancesByPoint(
  accounts: Account[],
  tenantKey: AppuserTenant['tenantKey'],
  pointDates: Date[],
  calendar: HistoryCalendar,
): Promise<Map<number, Map<number, AccountClose>>> {
  const byPoint = new Map<number, Map<number, AccountClose>>();
  for (const pointDate of pointDates) byPoint.set(pointDate.getTime(), new Map());
  if (accounts.length === 0 || pointDates.length === 0) return byPoint;

  const accountKeys = accounts.map((account) => account.accountKey);
  const points = pointDates.map((pointDate) => pointDate.toISOString());
  const nextDays = pointDates.map((pointDate) => nextUtcDay(pointDate).toISOString());
  const closes = pointDates.map((pointDate) => calendar.closeOf(pointDate).toISOString());
  const tenant = resolveTenantKeyNumber(tenantKey);
  // If every point closes by UTC midnight, let PostgreSQL remove both evening
  // aggregates at plan time instead of compiling them for every history request.
  const hasEvenings = closes.some((close, i) => close > (nextDays[i] ?? close));

  const { rows } = await sql<{ account_key: number; balance: null | number | string; evening: null | number | string; point_date: Date | string }>`
    select p.point_date as point_date, a.account_key as account_key, latest.appuser_currency_balance + coalesce(evening.amount, 0) as balance, evening.amount as evening
    from unnest(${points}::timestamptz[], ${nextDays}::timestamptz[], ${closes}::timestamptz[]) as p(point_date, next_day, close)
    cross join unnest(${accountKeys}::int[]) as a(account_key)
    cross join lateral (
         select coalesce(sum(booking.amount), 0) as amount, coalesce(bool_or(booking.amount is null), false) as unknown
         from (
           select ${CHAIN_AMOUNT_SQL} as amount
           from "transaction" t
           inner join "account" member_account on member_account."account_key" = t."account_key" and member_account."tenant_key" = ${tenant}
           where ${hasEvenings} and p.close > p.next_day
             and t."account_key" = a.account_key
             and t."tenant_key" = ${tenant}
             and t."deleted_at" is null
             and ${sql.raw(postedTransactionSql('t'))}
             and ${sql.raw(runningBalanceSql('t'))}
             and t."transaction_date" = p.next_day
         ) booking
       ) next_day_bookings
    left join lateral (
         select t.transaction_date, t.transaction_key,
                t."appuser_currency_balance" - case when t."transaction_date" > p.next_day then next_day_bookings.amount else 0 end as appuser_currency_balance
         from "transaction" t
         where t."account_key" = a.account_key
           -- Keep tenant equality as a filter on the ordered account scan. Otherwise PostgreSQL
           -- can intersect tenant and account bitmaps and sort the full history at every close.
           and (t."tenant_key" = ${tenant}) is true
           and t."deleted_at" is null
           and t."appuser_currency_balance" is not null
           and ${sql.raw(notExpiredTransactionSql('t'))}
           and t."transaction_date" < p.close
           and t."transaction_date" <> p.next_day
           and (t."transaction_date" < p.next_day or not next_day_bookings.unknown)
         order by t."transaction_date" desc, t."transaction_key" desc
         limit 1
       ) latest on true
    cross join lateral (
         select case
           when bool_or(entry.amount is null) then null
           when next_day_bookings.unknown then coalesce(sum(entry.amount), 0)
           else 0
         end as amount
         from (
           select ${CHAIN_AMOUNT_SQL} as amount
           from "transaction" t
           inner join "account" member_account on member_account."account_key" = t."account_key" and member_account."tenant_key" = ${tenant}
           where ${hasEvenings} and p.close > p.next_day
             and (latest.transaction_date is null or (t.transaction_date, t.transaction_key) > (latest.transaction_date, latest.transaction_key))
             and t."account_key" = a.account_key
             and t."tenant_key" = ${tenant}
             and t."deleted_at" is null
             and ${sql.raw(postedTransactionSql('t'))}
             and ${sql.raw(runningBalanceSql('t'))}
             and t."transaction_date" > p.next_day
             and t."transaction_date" < p.close
         ) entry
       ) evening`.execute(sqlQuery(DI.em));

  for (const row of rows) {
    byPoint.get(new Date(row.point_date).getTime())?.set(row.account_key, { balance: row.balance == null ? null : Number(row.balance), evening: row.evening == null ? null : Number(row.evening) });
  }
  return byPoint;
}

function relevantAccountsAt(accounts: Account[], pointDate: Date, calendar: HistoryCalendar): Account[] {
  return accounts.filter((account) => pointDate.getTime() >= calendar.dayOfRecord(account.createdAt).getTime());
}

function resolveTenantKeyNumber(tenantKey: AppuserTenant['tenantKey']): number {
  return typeof tenantKey === 'number' ? tenantKey : (tenantKey as unknown as { tenantKey: number }).tenantKey;
}

function startOfUtcDay(date: Date) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())); }

export default new NetWorthService();
