import { createHash } from 'node:crypto';

import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import {
  type AnswerCommand,
  type AnswerPayment,
  type AnswerRecord,
  type AnswerSummary,
  answerTransition,
  type HomeProgress,
} from '@wondermoney/shared';
import { fromZonedTime } from 'date-fns-tz';

import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { TenantType } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { visibleAccountWhere } from '@service/account/account-access';
import { LISBON_TIME_ZONE as zone } from '@service/budget/aggregation-periods';
import { noArrivalInProgress } from '@service/email/setup-activity';
import { reportScope, type ReportServiceInput } from '@service/reports/report-filters';
import { getMonthKey, monthRange } from '@service/reports/report-months';
import { getSpendingByCategoryReport } from '@service/reports/spendingByCategory.service';
import { findUnfinishedImport } from '@service/transaction-import/import-recovery';
import { transactionCalendarDay } from '@service/transaction/transaction-date-range';
import { transactionScopeWhere } from '@service/transaction/transaction-scope';
import { ConflictError, NotFoundError } from '@utils/errors';
import { addMoney } from '@utils/money';

export type Actor = Pick<ReportServiceInput, 'tenant' | 'user'>;
const base = { includePending: false, includeTransfers: false, timezone: zone };

export async function actOnProgress(actor: Actor, command: AnswerCommand, now: Date) {
  // Compute the authorized report before locking. No long-running aggregation or
  // second connection while holding the membership row. Compare its revision under lock.
  const snapshot = await membership(DI.em, actor);
  const expected = snapshot.homeProgress?.revision ?? 0;
  const current = await project(actor, snapshot, now, undefined, command.month);
  const updatedMember = await DI.em.transactional(async (tx) => {
    const member = await membership(tx, actor, true);

    const record: AnswerRecord = member.homeProgress ?? { revision: 0 };
    const { action } = command;
    if (
      (action === 'seen' && record.seen) ||
      (action === 'close' && record.closedAt) ||
      (action === 'snooze' && current.state === 'paused') ||
      (action === 'disable' && record.disabled)
    )
      return member;
    const updated = answerTransition(record, current.state, action, now, current.summary);
    if (record.revision !== expected || !updated || current.revision !== command.revision) throw new ConflictError('Home progress changed');
    if (action === 'disable') member.weeklyDevice = null;
    member.homeProgress = updated;
    await tx.flush();
    return member;
  });
  return project(actor, updatedMember, now);
}

export async function breakdown(
  actor: Actor,
  range: { from: string; to: string },
  account: null | string,
  detail?: string,
): Promise<'incomplete' | AnswerSummary> {
  const filters = {
    ...base,
    fromDate: fromZonedTime(range.from + 'T00:00:00', zone).toISOString(),
    toDate: fromZonedTime(range.to + 'T23:59:59.999', zone).toISOString(),
  };
  const counted = new Set<number>();
  const groups = new Map<string, { ids: Set<number>; system: boolean }>();
  const payments = new Map<number, AnswerPayment>();
  const report = await getSpendingByCategoryReport(
    { ...actor, filters },
    ({ amount, categoryKey, system, transaction }) => {
      const id = transaction.transactionKey;
      counted.add(id);
      const group = groups.get(categoryKey) ?? { ids: new Set<number>(), system };
      group.ids.add(id);
      groups.set(categoryKey, group);
      if (categoryKey !== detail || !transaction.transactionDate) return;
      payments.set(id, {
        amount: addMoney(payments.get(id)?.amount ?? 0, amount),
        date: transactionCalendarDay(transaction.transactionDate, zone),
        name: transaction.transactionMerchantKey?.name ?? transaction.description ?? null,
      });
    },
    !!detail,
  );
  if (!report.completeness.isComplete) return 'incomplete';
  return {
    account,
    categories: report.data
      .filter((row) => groups.has(row.categoryKey))
      .map((row) => ({
        amount: row.totalAmount,
        count: groups.get(row.categoryKey)?.ids.size ?? 0,
        key: row.categoryKey,
        name: row.name,
        system: groups.get(row.categoryKey)?.system ?? false,
      })),
    count: counted.size,
    currency: report.completeness.currencyCode,
    from: range.from,
    to: range.to,
    total: report.totals.totalAmount,
    ...(detail ? { payments: [...payments.values()].sort((a, b) => b.date.localeCompare(a.date)) } : {}),
  };
}

export async function membership(em: EntityManager, { tenant, user }: Actor, lock = false) {
  const row = await em.findOne(
    AppuserTenant,
    {
      appuserKey: user,
      deletedAt: null,
      recordActive: true,
      tenantKey: tenant,
    },
    lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } : {},
  );
  if (!row || row.role === HouseholdRole.VIEWER || user.accountType === AppuserAccountType.DEMO || tenant.tenantType !== TenantType.REGULAR) {
    throw new NotFoundError('Not found');
  }
  return row;
}

export async function readProgress(actor: Actor, now: Date, detail?: string, month?: string) {
  return project(actor, await membership(DI.em, actor), now, detail, month);
}

export async function spendingSource(actor: Actor, member: AppuserTenant, now: Date) {
  const appuserKey = actor.user.appuserKey;
  const tenantKey = actor.tenant.tenantKey;
  const accounts = await DI.em.find(
    Account,
    { ...visibleAccountWhere(appuserKey), tenantKey: actor.tenant },
    { fields: ['accountKey', 'accountName', 'bankUnavailableSince', 'closed'] },
  );
  if (!accounts.length) return 'waiting' as const;
  if (accounts.some((a) => !a.closed && a.bankUnavailableSince)) return 'incomplete' as const;
  const idle = noArrivalInProgress(now, 'membership');
  const active = await DI.em
    .getConnection()
    .execute<{ busy: number }[]>(
      'select 1 as busy from appuser_tenant m join appuser a on a.appuser_key=m.appuser_key where m.appuser_tenant_key=? and not (' + idle.sql + ')',
      [member.appuserTenantKey, ...idle.params],
      'all',
    );
  if (active.length > 0 || (await findUnfinishedImport(DI.em, { appuserKey, tenantKey }, now))) return 'updating' as const;
  return accounts;
}

async function latestPeriod(actor: Actor, now: Date) {
  const today = getMonthKey(now, zone);
  const fromDate = monthRange(String(Number(today.slice(0, 4)) - 1) + today.slice(4), zone).fromDate;
  const toDate = now.toISOString();
  const scope = reportScope({ ...base, fromDate, toDate }, actor.tenant, actor.user);
  const mostRecent = await DI.em.findOne(Transaction, transactionScopeWhere({ ...scope, direction: 'out' }), {
    fields: ['transactionDate'],
    orderBy: { transactionDate: 'DESC' },
  });
  if (!mostRecent?.transactionDate) return null;
  const day = transactionCalendarDay(mostRecent.transactionDate, zone);
  const month = day.slice(0, 7);
  const last = month === today ? now : new Date(monthRange(month, zone).toDate);
  return { from: month + '-01', to: transactionCalendarDay(last, zone) };
}

async function project(actor: Actor, member: AppuserTenant, now: Date, detail?: string, month?: string): Promise<HomeProgress> {
  const record = member.homeProgress ?? { revision: 0 };
  const result = (state: HomeProgress['state'], summary?: AnswerSummary): HomeProgress => ({
    // Bind the command to the membership and the exact answer shown, including edits and rollover.
    revision: createHash('sha256')
      .update(JSON.stringify([member.appuserTenantKey, record.revision, state, summary && { ...summary, payments: undefined }]))
      .digest('hex'),
    state,
    summary,
  });
  if (record.disabled) return result('disabled');
  if (record.closedAt) return result('closed');
  if (record.snoozeUntil && record.snoozeUntil > now.toISOString()) return result('paused');
  const accounts = await spendingSource(actor, member, now);
  if (typeof accounts === 'string') return result(accounts);
  // A full month selected in Reports can recover older imports when the
  // bounded lookup found no recent payments. Never replace a saved period.
  const recent = record.seen ?? (await latestPeriod(actor, now));
  const range =
    recent ??
    (month && month < getMonthKey(now, zone)
      ? {
          from: month + '-01',
          to: transactionCalendarDay(new Date(monthRange(month, zone).toDate), zone),
        }
      : null);
  if (!range) return result('waiting');
  const summary = await breakdown(actor, range, accounts.length === 1 ? (accounts[0]?.accountName ?? null) : null, detail);
  if (summary === 'incomplete') return result('incomplete');
  if (!summary.count || summary.total <= 0) return result('waiting');
  return result(record.seen ? 'answered' : 'ready', summary);
}
