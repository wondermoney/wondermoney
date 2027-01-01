import type { EntityManager } from '@mikro-orm/core';
import type Big from 'big.js';
import { subDays } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import { GoalActivityType } from '@entity/GoalActivity';
import { fundedSettlementAmountSql } from '@service/transaction/funded-settlement';
import { appliedReimbursementLinksForSql } from '@service/transaction/reimbursement-sql';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';
import { big, toNumber } from '@utils/money';

import { type PaidByGoal, paidByGoals, paidIn, type StoredPayment } from './goal-payment';
import { balanceIncludes, type EnteredBalance, type GoalSpending } from './goal-summary.service';

/** What each goal spent, by goal key. */
export type SpendingByGoal = ReadonlyMap<number, readonly GoalSpending[]>;

/** The part of a spending entry that is kept when its payment is not (an export that leaves it out). */
export interface DetachedSpending { countedAmount: number; inBalanceWhenSpent: boolean | null }

interface DetachedRow {
  activity_key: number;
  amount: null | number | string;
  counted: null | number | string;
  goal_key: number;
  in_balance: boolean | null;
  occurred_ms: number;
  type: GoalActivityType;
}

interface FundingRow extends PaymentRow {
  /** What every goal paid of the payment, as an amount of this funding's currency. */
  funded: Big;
}

interface PaymentRow extends PaidByGoal, StoredPayment {
  created_ms: number;
  date_ms: null | number;
  funding_key: number;
  goal_key: number;
  in_balance: boolean | null;
  pays: boolean;
  refunded: null | number | string;
  transaction_key: number;
}

const DAY = 'yyyy-MM-dd';

/**
 * What `Goal.currentBalanceIncludesUntil` holds for a balance entered `now` by someone in `timeZone`
 * (UTC when the request names none). A goal's first balance, before the goal paid anything, includes
 * nothing of today, so a payment made today is new. A later one is what is owed after today's
 * payments, whichever was entered first.
 */
export function balanceIncludesUntil(now: Date, { isFirst, timeZone = 'UTC' }: { isFirst: boolean; timeZone?: string }): string {
  const today = formatInTimeZone(now, timeZone, DAY);
  // Calendar arithmetic on the date alone, so that a clock change never skips a day.
  const day = isFirst ? formatInTimeZone(subDays(new Date(`${today}T12:00:00.000Z`), 1), 'UTC', DAY) : today;
  const end = endOfDay(day, timeZone);
  return formatInTimeZone(end, timeZone, "yyyy-MM-dd'T'HH:mm:ss.SSSxxx");
}

/** The last instant of `day` in `timeZone`. Where the clocks go back at midnight, 23:59:59.999 comes twice: it is the second. */
function endOfDay(day: string, timeZone: string): Date {
  let end = fromZonedTime(`${day}T23:59:59.999`, timeZone).getTime();
  while (formatInTimeZone(new Date(end + 1), timeZone, DAY) === day) end += 60 * 60 * 1000;
  return new Date(end);
}

/**
 * What each of the goals spent, without what was unlinked. It is worked out for the whole household,
 * payments on accounts the member asking may not see included, so that everyone reads one figure:
 * only totals of it may leave the API.
 *
 * A payment counts for no more than it is now, less its refunds: nothing once it is deleted or the
 * bank retracted it. A hidden one counts, since its money left.
 */
export async function loadGoalSpending(em: EntityManager, tenantKey: number, goalKeys: readonly number[]): Promise<SpendingByGoal> {
  if (goalKeys.length === 0) return new Map();
  const linked = (await loadFundings(em, tenantKey, goalKeys)).map((row) => ({ goalKey: row.goal_key, spending: linkedSpending(row) }));
  const detached = (await loadDetached(em, tenantKey, goalKeys)).map((row) => ({ goalKey: row.goal_key, spending: detachedSpending(row) }));
  const byGoal = Map.groupBy([...linked, ...detached], (entry) => entry.goalKey);
  return new Map([...byGoal].map(([goalKey, entries]) => [goalKey, entries.map(({ spending }) => spending)]));
}

/**
 * What to keep of the goals' spending entries, by activity key, for an export that leaves their
 * payment out: how much of it still counts, and whether the balance included it when it was spent.
 * An entry that was unlinked, or undoes one, counts nothing.
 */
export async function spendingWithoutPayments(em: EntityManager, tenantKey: number, goals: ReadonlyMap<number, EnteredBalance>): Promise<Map<number, DetachedSpending>> {
  const goalKeys = [...goals.keys()];
  if (goalKeys.length === 0) return new Map();
  const spending = new Map((await loadFundings(em, tenantKey, goalKeys)).map((row) => [row.funding_key, linkedSpending(row)]));
  // A funding and its entry are written together, so the nth of a goal and payment belong together.
  const entries = (await em.getConnection().execute(
    `select a.goal_activity_key as activity_key, a.goal_key, f.funding_key
    from (select goal_activity_key, goal_key, transaction_key, type, row_number() over (partition by goal_key, transaction_key, type order by goal_activity_key) as nth
      from goal_activity where tenant_key = ? and goal_key in (?) and deleted_at is null and transaction_key is not null and type in (?)) a
    left join (select goal_transaction_funding_key as funding_key, goal_key, transaction_key, row_number() over (partition by goal_key, transaction_key order by goal_transaction_funding_key) as nth
      from goal_transaction_funding where tenant_key = ? and goal_key in (?) and deleted_at is null) f
      on f.goal_key = a.goal_key and f.transaction_key = a.transaction_key and f.nth = a.nth and a.type = ?`,
    [tenantKey, goalKeys, SPENDING_TYPES, tenantKey, goalKeys, GoalActivityType.SPENT_FROM_GOAL],
    'all',
    em.getTransactionContext(),
  )) as { activity_key: number; funding_key: null | number; goal_key: number }[];
  return new Map(entries.map((entry): [number, DetachedSpending] => {
    const spent = entry.funding_key === null ? undefined : spending.get(entry.funding_key);
    const balance = goals.get(entry.goal_key);
    if (!spent || !balance) return [entry.activity_key, { countedAmount: 0, inBalanceWhenSpent: null }];
    // Spent before the balance was entered, it is in it by that; how it was before still tells what the month needs.
    const enteredSince = balance.currentBalanceEnteredAt != null && spent.spentAt <= balance.currentBalanceEnteredAt;
    return [entry.activity_key, { countedAmount: spent.amount, inBalanceWhenSpent: enteredSince ? spent.inBalanceWhenSpent === true : balanceIncludes(balance, spent) }];
  }));
}

const SPENDING_TYPES = [GoalActivityType.SPENT_FROM_GOAL, GoalActivityType.TRANSACTION_FUNDING_REVERSED];

/** The goals' live fundings with their payments. */
async function loadFundings(em: EntityManager, tenantKey: number, goalKeys: readonly number[]): Promise<FundingRow[]> {
  const rows = (await em.getConnection().execute(
    `select f.goal_transaction_funding_key as funding_key, f.goal_key, f.transaction_key, f.amount, f.currency_key as currency, f.in_balance_when_spent as in_balance,
      (extract(epoch from f.created_at) * 1000)::float8 as created_ms,
      (extract(epoch from t.transaction_date) * 1000)::float8 as date_ms, t.deleted_at is null and ${notExpiredTransactionSql('t')} as pays,
      t.appuser_settlement_amount as "ownerAmount", t.appuser_currency_key as "ownerCurrency", t.settlement_currency_key as "settlementCurrency",
      coalesce(t.edited_settlement_amount, t.settlement_amount) as settlement, ${fundedSettlementAmountSql('t')} as standing,
      (select sum(applied.applied_amount) from (${appliedReimbursementLinksForSql('link.expense_transaction_key = t.transaction_key')}) applied) as refunded
    from goal_transaction_funding f join "transaction" t on t.transaction_key = f.transaction_key and t.tenant_key = f.tenant_key
    where f.tenant_key = ? and f.deleted_at is null and f.reversed_at is null
      and f.transaction_key in (select paid.transaction_key from goal_transaction_funding paid where paid.tenant_key = ? and paid.goal_key in (?))
    order by f.goal_transaction_funding_key`,
    [tenantKey, tenantKey, goalKeys],
    'all',
    em.getTransactionContext(),
  )) as PaymentRow[];
  // Other goals' parts of the same payments were read for `funded`.
  const byPayment = Map.groupBy(rows, (row) => row.transaction_key);
  const wanted = new Set(goalKeys);
  return rows.flatMap((row) => (wanted.has(row.goal_key) ? [{ ...row, funded: paidByGoals(row, byPayment.get(row.transaction_key) ?? [], row.currency).amount }] : []));
}

/** The goals' spending entries whose payment a restored export left out. */
function detachedSpending(row: DetachedRow): GoalSpending {
  const spentAt = new Date(row.occurred_ms);
  const amount = Number(row.amount ?? 0);
  // An older export kept only the entries: spending counts in full on its day, and an undo takes it back.
  if (row.counted === null) {
    const signed = row.type === GoalActivityType.SPENT_FROM_GOAL ? amount : -amount;
    return { amount: signed, date: spentAt, inBalanceWhenSpent: null, spent: signed, spentAt };
  }
  return { amount: Number(row.counted), date: null, inBalanceWhenSpent: row.in_balance, spent: row.in_balance === null ? 0 : amount, spentAt };
}

function linkedSpending(row: FundingRow): GoalSpending {
  const spentAt = new Date(row.created_ms);
  return { amount: countedAmount(row), date: row.date_ms === null ? spentAt : new Date(row.date_ms), inBalanceWhenSpent: row.in_balance, spent: Number(row.amount), spentAt };
}

async function loadDetached(em: EntityManager, tenantKey: number, goalKeys: readonly number[]): Promise<DetachedRow[]> {
  return (await em.getConnection().execute(
    `select goal_activity_key as activity_key, goal_key, type, amount, counted_amount as counted, in_balance_when_spent as in_balance, (extract(epoch from occurred_at) * 1000)::float8 as occurred_ms
    from goal_activity where tenant_key = ? and goal_key in (?) and deleted_at is null and transaction_key is null and type in (?) order by goal_activity_key`,
    [tenantKey, goalKeys, SPENDING_TYPES],
    'all',
    em.getTransactionContext(),
  )) as DetachedRow[];
}

/**
 * What one funding still pays, in its own currency: all of it while its payment is as large as what goals
 * put into it, and otherwise its share of what stands.
 */
function countedAmount(row: FundingRow): number {
  const settled = row.settlement === null ? null : big(row.settlement).neg();
  if (!row.pays || settled?.lte(0)) return 0;
  // Settled amounts are in the account's currency: here they only give the shares that stand and are kept.
  const standing = big(row.standing).neg();
  const [standingShare, keptShare] = settled ? [standing.div(settled), standing.minus(big(row.refunded)).div(settled)] : [big(1), big(1)];
  const paid = paidIn(row, row.currency);
  if (keptShare.lte(0) || paid?.lte(0)) return 0;
  if (!paid) return toNumber(big(row.amount).times(keptShare));
  const stands = paid.times(standingShare);
  return toNumber(big(row.amount).times(paid).times(keptShare).div(row.funded.gt(stands) ? row.funded : stands));
}
