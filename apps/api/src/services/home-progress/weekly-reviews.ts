import { createHash } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import type { WeekCommand, WeekDetail, WeekEntry, WeekOverview, WeekStatus } from '@wondermoney/shared';

import { DI } from '@app/database/di';
import type { AppuserTenant } from '@entity/AppuserTenant';
import { WeeklySpendingReview } from '@entity/WeeklySpendingReview';
import { recordServiceEvent } from '@service/analytics/service-events.service';
import { getLisbonWeeklyPeriod, LISBON_TIME_ZONE } from '@service/budget/aggregation-periods';
import { transactionCalendarDay } from '@service/transaction/transaction-date-range';
import { ConflictError, NotFoundError } from '@utils/errors';
import { addMoney } from '@utils/money';

import { type Actor, breakdown, membership, spendingSource } from './home-progress';

const pageSize = 8;
const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
// Arithmetic on calendar labels only. The report converts each boundary to a Lisbon instant.
const day = (date: string, offset: number) => {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const range = (from: string) => ({ from, to: day(from, 6) });

export function availableWeek(seen: string, now: Date) {
  const { subjectWeek } = getLisbonWeeklyPeriod(now.toISOString());
  if (new Date(seen) >= subjectWeek.start) return null;
  return range(transactionCalendarDay(subjectWeek.start, LISBON_TIME_ZONE));
}

export async function decideWeek(actor: Actor, ref: string, command: WeekCommand, now: Date): Promise<WeekOverview> {
  const member = await membership(DI.em, actor);
  const week = windowFor(member, now);
  if (!week) throw new ConflictError('Review window changed');
  const previous = await decision(DI.em, member, week.from);
  if (entryFor(member, week.from, previous).ref !== ref) throw new ConflictError('Review window changed');
  const current = await project(actor, member, week.from, previous, now, false);
  const expected = previous?.revision ?? 0;
  const expectedMember = member.homeProgress?.revision;
  const { action } = command;
  // Serialize the first insert as well as later changes on the parent row.
  const changed = await DI.em.transactional(async (tx) => {
    const locked = await membership(tx, actor, true);
    const row = await decision(tx, locked, week.from);
    const state = status(row);
    if (
      (action === 'finish' && state === 'finished') ||
      (action === 'skip' && state === 'skipped') ||
      (action === 'reopen' && state === 'ready' && row?.reopenedAt)
    )
      return false;
    if (
      !current.summary ||
      expectedMember !== locked.homeProgress?.revision ||
      expected !== (row?.revision ?? 0) ||
      command.revision !== current.entry.revision ||
      state !== (action === 'reopen' ? 'skipped' : 'ready')
    )
      throw new ConflictError('Review changed');
    const update = row ?? tx.create(WeeklySpendingReview, { membership: locked, ref, revision: 0, weekStart: week.from });
    update.revision++;
    update.scope = current.scope;
    if (action === 'finish') update.finishedAt = now;
    if (action === 'skip') {
      update.skippedAt = now;
      update.reopenedAt = null;
    }
    if (action === 'reopen') update.reopenedAt = now;
    await tx.flush();
    return true;
  });
  if (changed && action !== 'reopen')
    await recordServiceEvent(DI.em, actor.user, action === 'finish' ? 'weekly_review_finished' : 'weekly_review_skipped', {});
  return listWeeks(actor, now);
}

export async function listWeeks(actor: Actor, now: Date, before?: string): Promise<WeekOverview> {
  const member = await membership(DI.em, actor);
  const week = windowFor(member, now);
  const month = transactionCalendarDay(getLisbonWeeklyPeriod(now.toISOString()).subjectWeek.end, LISBON_TIME_ZONE).slice(0, 7);
  if (!member.homeProgress?.seen) return { completed: 0, history: [], month, started: false };
  const next = new Date(month + '-01');
  next.setUTCMonth(next.getUTCMonth() + 1);
  // A review belongs to the month of the Monday it opened, even if the
  // payments were in December or the member finished in a different month.
  const completed = await DI.em.count(WeeklySpendingReview, {
    finishedAt: { $ne: null },
    membership: member,
    weekStart: { $gte: day(month + '-01', -7), $lt: day(next.toISOString(), -7) },
  });
  const rows = await DI.em.find(
    WeeklySpendingReview,
    {
      $or: [{ finishedAt: { $ne: null } }, { reopenedAt: null, skippedAt: { $ne: null } }],
      membership: member,
      ...(before ? { weekStart: { $lt: before } } : {}),
    },
    { limit: pageSize + 1, orderBy: { weekStart: 'DESC' }, refresh: true },
  );
  const history = rows.slice(0, pageSize).map((row) => entryFor(member, row.weekStart, row));
  // Released apps show `current` on Home, so a member who turned reviews off there gets it apart.
  const offHome = !!member.homeProgress.disabled;
  const result: WeekOverview = {
    completed,
    history,
    month,
    started: !!week && !offHome,
    ...(rows.length > pageSize ? { before: history.at(-1)?.from } : {}),
  };
  if (!week || before) return result;
  const row = await decision(DI.em, member, week.from);
  const current = await project(actor, member, week.from, row, now, false);
  if (current.summary) result[offHome ? 'reportsCurrent' : 'current'] = current.entry;
  return result;
}

export async function readWeek(actor: Actor, ref: string, now: Date): Promise<WeekDetail> {
  const member = await membership(DI.em, actor);
  const week = windowFor(member, now);
  const row = await DI.em.findOne(WeeklySpendingReview, { membership: member, ref });
  const from = row?.weekStart ?? week?.from;
  if (!from || (!row && entryFor(member, from, null).ref !== ref) || (status(row) === 'ready' && week?.from !== from))
    throw new NotFoundError('Review not found');
  const detail = await project(actor, member, from, row, now, true);
  if (!detail.summary && !row) throw new NotFoundError('Review not found');
  return { comparison: 'comparison' in detail ? detail.comparison : undefined, entry: detail.entry, summary: detail.summary };
}

function decision(em: EntityManager, member: AppuserTenant, weekStart: string) {
  return em.findOne(WeeklySpendingReview, { membership: member, weekStart }, { refresh: true });
}

function entryFor(member: AppuserTenant, from: string, row: null | WeeklySpendingReview, evidence?: unknown): WeekEntry {
  const ref = row?.ref ?? digest('week', member.appuserTenantKey, member.appuserKey.appuserKey, from);
  return { ...range(from), ref, revision: digest(ref, member.homeProgress?.revision, row?.revision ?? 0, evidence), status: status(row) };
}

async function project(actor: Actor, member: AppuserTenant, from: string, row: null | WeeklySpendingReview, now: Date, compare: boolean) {
  const accounts = await spendingSource(actor, member, now);
  const empty = { comparison: undefined, entry: entryFor(member, from, row), scope: undefined, summary: undefined };
  if (typeof accounts === 'string') return empty;
  const account = accounts.length === 1 ? (accounts[0]?.accountName ?? null) : null;
  const summary = await breakdown(actor, range(from), account);
  if (summary === 'incomplete' || summary.total <= 0 || !summary.count) return empty;
  const scope = digest(
    summary.currency,
    accounts.map((a) => a.accountKey).sort((a, b) => a - b),
  );
  const result = { entry: entryFor(member, from, row, [scope, summary]), scope, summary };
  const previous = range(day(from, -7));
  const seen = member.homeProgress?.seen;
  // The earlier week must itself have been a full eligible week. The two
  // projections also have to agree with the scope at each saved decision.
  if (!compare || !seen || transactionCalendarDay(new Date(seen.at), LISBON_TIME_ZONE) >= previous.from || (row && row.scope !== scope))
    return result;
  const prior = await decision(DI.em, member, previous.from);
  if (prior && prior.scope !== scope) return result;
  const before = await breakdown(actor, previous, account);
  if (before === 'incomplete' || before.currency !== summary.currency || !before.count || before.total <= 0) return result;
  return { ...result, comparison: { ...previous, difference: addMoney(summary.total, -before.total) } };
}

function status(row: null | WeeklySpendingReview): WeekStatus {
  if (row?.finishedAt) return 'finished';
  return row?.skippedAt && !row.reopenedAt ? 'skipped' : 'ready';
}

function windowFor(member: AppuserTenant, now: Date) {
  const progress = member.homeProgress;
  if (!progress?.seen) return null;
  return availableWeek(progress.seen.at, now);
}
