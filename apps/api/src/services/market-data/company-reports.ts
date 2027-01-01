import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { sql } from '@mikro-orm/core';

import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { CompanyReport } from '@entity/CompanyReport';
import logger from '@utils/logger';

import { MarketDataProviderError } from './errors';
import { type CompanyReports, hasStatements, isEmptyReport, type ReportPart } from './providers/types';
import { marketData, type MarketDataAnswer } from './registry';

const MINUTE = 60_000;
const FRESH_MS = 12 * 60 * MINUTE;
const RETRY_MINUTES = [15, 60, 240];
export type SavedReport = MarketDataAnswer<CompanyReports> & { fetchedAt: Date };

function saved(row: CompanyReport): SavedReport | undefined {
  return row.answer && row.fetchedAt ? { ...row.answer, fetchedAt: row.fetchedAt } : undefined;
}

/** When this part of a report was fetched: earlier than the report when a later reply came without it. */
export const partFetchedAt = ({ fetchedAt, value }: SavedReport, part: ReportPart): string => value.keptSince?.[part] ?? fetchedAt.toISOString();

/** The reply, with the saved parts it lacks. Yahoo leaves one out now and then. */
function keepMissingParts(reply: CompanyReports, last: SavedReport): CompanyReports {
  const missing: ReportPart[] = [];
  if (!reply.figures && last.value.figures) missing.push('figures');
  if (!reply.profile && last.value.profile) missing.push('profile');
  // One currency stands for both statements, so a saved one in another currency can't go beside a new one.
  const newStatements = hasStatements(reply);
  if (!newStatements || reply.currency === last.value.currency) {
    if (!reply.earnings.length && last.value.earnings.length) missing.push('earnings');
    if (!reply.financials.length && last.value.financials.length) missing.push('financials');
  }
  if (!missing.length) return reply;
  return {
    ...reply,
    ...Object.fromEntries(missing.map((part) => [part, last.value[part]])),
    currency: newStatements ? reply.currency : last.value.currency,
    keptSince: Object.fromEntries(missing.map((part) => [part, partFetchedAt(last, part)])),
  };
}

/** Claim one lookup across API replicas and worker ticks, without holding a connection during HTTP.
 * next_attempt_at also recovers a claim if its process dies. Only the current claim can publish. */
async function claimLookup(symbol: string, claim: string): Promise<boolean> {
  const claimed = await DI.em.getConnection().execute<{ symbol: string }[]>(`
    insert into company_report (symbol, created_at, updated_at, claim, next_attempt_at)
    values (?, now(), now(), ?, now() + interval '2 minutes')
    on conflict (symbol) do update set
      claim = excluded.claim, updated_at = now(), next_attempt_at = excluded.next_attempt_at
    where company_report.deleted_at is null and (
      company_report.next_attempt_at <= now() or (
        company_report.next_attempt_at is null and (company_report.fetched_at is null or company_report.fetched_at <= ?)
      )
    ) returning symbol`, [symbol, claim, new Date(Date.now() - FRESH_MS)]);
  return claimed.length > 0;
}

async function fetchReport(symbol: string, claim: string, previous: CompanyReport | null): Promise<SavedReport> {
  let answer: MarketDataAnswer<CompanyReports>;
  try {
    answer = await marketData().reports(symbol);
    const last = previous && saved(previous);
    if (last && !isEmptyReport(last.value)) {
      // Yahoo can return a successful but empty summary during an outage.
      if (isEmptyReport(answer.value)) throw new MarketDataProviderError(answer.provider, 'parse_error', 'Previously available company report was empty');
      answer = { ...answer, value: keepMissingParts(answer.value, last) };
    }
  } catch (error) {
    const failures = previous?.nextAttemptAt ? previous.failures + 1 : 1;
    const delay = RETRY_MINUTES[failures - 1];
    const retryAfter = error instanceof MarketDataProviderError ? error.retryAfter ?? 0 : 0;
    const nextAttemptAt = delay ? sql<Date>`now() + ${Math.max(delay * MINUTE, retryAfter * 1000)} * interval '1 millisecond'` : null;
    await DI.em.nativeUpdate(CompanyReport, { claim, symbol }, { claim: null, failures, nextAttemptAt, updatedAt: new Date() });
    throw error;
  }
  const fetchedAt = new Date();
  const published = await DI.em.nativeUpdate(CompanyReport, { claim, symbol }, {
    answer, claim: null, failures: 0, fetchedAt, nextAttemptAt: null, updatedAt: fetchedAt,
  });
  if (!published) {
    // A replacement worker took over an expired claim. Prefer its newer result.
    const current = await DI.em.findOne(CompanyReport, { deletedAt: null, symbol }, { disableIdentityMap: true });
    if (current) return saved(current) ?? { ...answer, fetchedAt };
  }
  return { ...answer, fetchedAt };
}

/** The last good report, however old, without asking for a new one. */
export async function savedCompanyReport(symbol: string): Promise<SavedReport | undefined> {
  const row = await DI.em.findOne(CompanyReport, { deletedAt: null, symbol: symbol.trim().toUpperCase() }, { disableIdentityMap: true });
  return row ? saved(row) : undefined;
}

/** A visitor can populate any ticker. A stale hit stays available while a refresh or retry is pending. */
export async function loadCompanyReport(symbol: string): Promise<SavedReport> {
  const deadline = Date.now() + 16_000;
  do {
    const row = await DI.em.findOne(CompanyReport, { deletedAt: null, symbol }, { disableIdentityMap: true });
    const cached = row && saved(row);
    if (cached && cached.fetchedAt.getTime() > Date.now() - FRESH_MS) return cached;
    if (row?.nextAttemptPending) {
      if (cached) return cached;
      if (!row.claim) throw new MarketDataProviderError('yahoo', 'server_error', 'Company report retry pending');
      // Another replica is fetching the very first answer. Wait only for that cold miss.
      await sleep(250);
      continue;
    }
    const claim = randomUUID();
    if (!await claimLookup(symbol, claim)) {
      if (cached) return cached;
      await sleep(250);
      continue;
    }
    try {
      return await fetchReport(symbol, claim, row);
    } catch (error) {
      if (!cached) throw error;
      logger.warn({ symbol }, 'Company report refresh failed, serving the last successful report');
      return cached;
    }
  } while (Date.now() < deadline);
  throw new MarketDataProviderError('yahoo', 'timeout', 'Company report lookup still pending');
}

/** One daily pass across households. Only public symbols enter the work list. */
export async function queueTrackedReports(): Promise<void> {
  if (!marketData().has('reports')) return;
  await DI.em.getConnection().execute(`
    insert into company_report (symbol, created_at, updated_at, next_attempt_at)
    select symbol, now(), now(), now() from (
      select upper(trim(w.symbol)) as symbol from watchlist w
      join tenant t on t.tenant_key = w.tenant_key and t.deleted_at is null and t.record_active
      join appuser_tenant m on m.tenant_key = w.tenant_key and m.appuser_key = w.appuser_key
      join appuser u on u.appuser_key = m.appuser_key
      where w.deleted_at is null and m.deleted_at is null and m.record_active and u.deleted_at is null and u.record_active
      union
      select upper(trim(a.symbol)) from financial_transaction ft
      join financial_asset a on a.financial_asset_key = ft.financial_asset_key
      join portfolio p on p.portfolio_key = ft.portfolio_key and p.tenant_key = ft.tenant_key
      join tenant t on t.tenant_key = p.tenant_key and t.deleted_at is null and t.record_active
      where ft.deleted_at is null and p.deleted_at is null and p.closed_at is null
        and a.deleted_at is null and a.is_actively_trading and ft.financial_transaction_type_key in (?, ?)
    ) tracked where length(symbol) between 1 and 20
    on conflict (symbol) do update set next_attempt_at = now(), failures = 0, updated_at = now()
      where company_report.deleted_at is null and company_report.next_attempt_at is null
        and (company_report.fetched_at is null or company_report.fetched_at <= ?)`,
  [FINANCIAL_TRANSACTION_TYPES.BUY, FINANCIAL_TRANSACTION_TYPES.SELL, new Date(Date.now() - FRESH_MS)]);
}

/** Drain a bounded page in order. The next tick resumes anything we did not reach. */
export async function refreshPendingReports(): Promise<void> {
  if (!marketData().has('reports')) return;
  const deadline = Date.now() + 4 * MINUTE;
  const rows = await DI.em.find(CompanyReport, { deletedAt: null, nextAttemptAt: { $lte: sql<Date>`now()` } }, {
    disableIdentityMap: true, limit: 100, orderBy: { nextAttemptAt: 'asc', symbol: 'asc' },
  });
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    const claim = randomUUID();
    if (!await claimLookup(row.symbol, claim)) continue;
    try {
      await fetchReport(row.symbol, claim, row);
    } catch (error) {
      logger.warn({ symbol: row.symbol }, 'Background company report refresh failed');
      if (error instanceof MarketDataProviderError && error.code === 'rate_limit') break;
    }
  }
}
