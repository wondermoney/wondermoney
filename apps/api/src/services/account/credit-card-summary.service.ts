import type { EntityManager } from '@mikro-orm/postgresql';

import { visibleAccountCond } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { AppuserAccountPosition } from '@entity/AppuserAccountPosition';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Installment } from '@entity/Installment';
import { basisPointsMatching, loadAccountOwnership, ownershipPartsOf } from '@service/household/account-ownership';
import { loadActiveMembers, type MemberFilter } from '@service/household/member-attribution';
import { accountNameOrNull } from '@utils/account-name';
import { DISPLAY_SCALE, sumMoney, toNumber } from '@utils/money';

import { type CreditCardCycle, isInStatement, statementForDate, toCalendarDate, utcDayNumber } from './credit-card-cycle';
import { type CreditCardStatement, getCreditCardStatements } from './credit-card-statement.service';

/**
 * Every credit card the viewer can see, each with the figures Home shows for it: the statement
 * counting charges today, the installments scheduled in it, and the last closed statement while it
 * is still unpaid. One call for every card, so Home costs one request however many cards there are.
 *
 * - **Visibility** is the account's: a shared card is everyone's, a private one its owner's and the
 *   members it is shared with. The rule is in the query itself (`visibleAccountCond`), not only in
 *   the request's tenant filter, so the service never lists a card the viewer cannot open.
 * - **Member filter** (`members`): a card is listed for a member when they hold any part of it
 *   (`account-ownership.ts`: its ownership shares, else its owner, or Shared when joint), the same
 *   test net worth uses to decide whether an account counts for them. A statement is billed whole,
 *   so its figures are never split.
 * - The statement figures are `getCreditCardStatements`', so Home agrees with the card's
 *   statements tab to the cent.
 */

/** The statement counting charges today. */
export interface OpenStatementSummary {
  /** What the statement owes so far: its charges less the payments counted against it. */
  balance: number;
  charges: number;
  dueDate: string;
  payments: number;
  periodEnd: string;
  periodStart: string;
}

/** The last closed statement, while something on it is still to pay. */
export interface CreditCardSummaryDto {
  accountKey: number;
  /** Null when the account has no name (none stored, or only spaces). */
  accountName: null | string;
  currency: string;
  /** The installments scheduled in the open statement, paid or not: their sum and how many. */
  installments: { amount: number; count: number };
  openStatement: OpenStatementSummary;
  /** The last closed statement while it is unpaid; null once it is paid, or before the card had one. */
  unpaidStatement: null | UnpaidStatementSummary;
}

export interface CreditCardSummaryInput {
  /** The viewer: whose visibility decides which cards exist. */
  appuserKey: number;
  /** Narrows the cards to the ones these members hold a part of; absent, every visible card. */
  members?: MemberFilter;
  tenantKey: number;
  today: Date;
}

export interface UnpaidStatementSummary {
  /** What is still to pay on it. */
  balance: number;
  dueDate: string;
  periodEnd: string;
  periodStart: string;
  /** `overdue` once its due date has passed; `closed` until then (the due day itself included). */
  status: 'closed' | 'overdue';
}

const DAY_MS = 86_400_000;

/** The statement before the one `today` is in. */
function previousPeriodEnd(cycle: CreditCardCycle, today: Date): Date {
  const open = statementForDate(cycle, today);
  return statementForDate(cycle, new Date(open.periodStart.getTime() - DAY_MS)).periodEnd;
}

/**
 * The open statement and the last closed one from a card's statements. The open one is the
 * statement containing `today`; the last closed one is reported only while it is unpaid.
 */
export function pickCardStatements(statements: readonly CreditCardStatement[], today: Date): { open: CreditCardStatement | undefined; unpaid: null | UnpaidStatementSummary } {
  const todayDay = utcDayNumber(today);
  const open = statements.find((statement) => statement.isCurrent);
  const closed = statements.filter((statement) => utcDayNumber(new Date(`${statement.periodEnd}T00:00:00.000Z`)) < todayDay).at(-1);
  const unpaid = closed && (closed.status === 'closed' || closed.status === 'overdue')
    ? { balance: closed.balance, dueDate: closed.dueDate, periodEnd: closed.periodEnd, periodStart: closed.periodStart, status: closed.status }
    : null;
  return { open, unpaid };
}

/** The visible, open card accounts of the tenant, with their cycle, in the viewer's account order. */
async function loadVisibleCards(em: EntityManager, input: CreditCardSummaryInput): Promise<{ account: Account; detail: CreditCardDetail }[]> {
  const details = await em.find(CreditCardDetail, { deletedAt: null, tenantKey: { tenantKey: input.tenantKey } });
  if (details.length === 0) return [];
  const detailByAccount = new Map(details.map((detail) => [detail.accountKey.accountKey, detail]));
  const accounts = await em.find(
    Account,
    {
      $and: [visibleAccountCond(input.appuserKey)],
      accountKey: { $in: [...detailByAccount.keys()] },
      closed: false,
      deletedAt: null,
      tenantKey: { tenantKey: input.tenantKey },
    },
    { orderBy: [{ accountName: 'asc' }, { accountKey: 'asc' }], populate: ['currencyKey'] },
  );
  const positions = await em.find(AppuserAccountPosition, { accountKey: { accountKey: { $in: accounts.map((account) => account.accountKey) } }, appuserKey: { appuserKey: input.appuserKey } });
  const positionOf = new Map(positions.map((position) => [position.accountKey.accountKey, position.position]));
  // Stable: the name order survives among accounts the viewer has not placed, which come last.
  accounts.sort((a, b) => (positionOf.get(a.accountKey) ?? Number.MAX_SAFE_INTEGER) - (positionOf.get(b.accountKey) ?? Number.MAX_SAFE_INTEGER));
  return accounts.flatMap((account) => {
    const detail = detailByAccount.get(account.accountKey);
    return detail ? [{ account, detail }] : [];
  });
}

/** The cards a member filter keeps: those its members hold any part of. */
async function keepMembersCards<T extends { account: Account }>(em: EntityManager, cards: T[], input: CreditCardSummaryInput): Promise<T[]> {
  const members = input.members;
  if (!members || cards.length === 0) return cards;
  const [active, ownership] = await Promise.all([
    loadActiveMembers(em, input.tenantKey),
    loadAccountOwnership(em, input.tenantKey, cards.map(({ account }) => account.accountKey)),
  ]);
  const activeKeys = new Set(active.keys());
  return cards.filter(({ account }) => {
    const parts = ownershipPartsOf({ isJoint: account.isJoint, ownerAppuserKey: account.accountOwnerAppuserKey?.appuserKey }, ownership.get(account.accountKey) ?? [], activeKeys);
    return basisPointsMatching(parts, members) > 0;
  });
}

/** The installments of live plans on these cards scheduled between two days, by card. */
export async function listCreditCardSummaries(em: EntityManager, input: CreditCardSummaryInput): Promise<CreditCardSummaryDto[]> {
  const cards = await keepMembersCards(em, await loadVisibleCards(em, input), input);
  if (cards.length === 0) return [];

  const withCycle = cards.map(({ account, detail }) => {
    const cycle: CreditCardCycle = { paymentDueDay: detail.paymentDueDay, statementCloseDay: detail.statementCloseDay };
    return { account, cycle, detail, open: statementForDate(cycle, input.today) };
  });
  const earliest = new Date(Math.min(...withCycle.map(({ open }) => open.periodStart.getTime())));
  const latest = new Date(Math.max(...withCycle.map(({ open }) => open.periodEnd.getTime())));
  const installments = await loadInstallments(em, input.tenantKey, withCycle.map(({ account }) => account.accountKey), earliest, latest);

  const summaries: CreditCardSummaryDto[] = [];
  for (const { account, cycle, detail, open: period } of withCycle) {
    // The last closed statement and the open one: from the close of the one before, through today.
    const statements = await getCreditCardStatements(em, {
      accountKey: account.accountKey,
      creditLimit: detail.creditLimit,
      cycle,
      from: previousPeriodEnd(cycle, input.today),
      to: input.today,
      today: input.today,
    });
    const { open, unpaid } = pickCardStatements(statements, input.today);
    if (!open) continue;
    const scheduled = (installments.get(account.accountKey) ?? []).filter((row) => isInStatement(period, row.scheduledDate));
    summaries.push({
      accountKey: account.accountKey,
      accountName: accountNameOrNull(account.accountName),
      currency: account.currencyKey.code,
      installments: { amount: sumMoney(scheduled.map((row) => row.amount), DISPLAY_SCALE), count: scheduled.length },
      openStatement: {
        balance: open.balance,
        charges: open.charges,
        dueDate: open.dueDate,
        payments: open.payments,
        periodEnd: open.periodEnd,
        periodStart: open.periodStart,
      },
      unpaidStatement: unpaid,
    });
  }
  return summaries;
}

async function loadInstallments(em: EntityManager, tenantKey: number, accountKeys: number[], from: Date, to: Date): Promise<Map<number, { amount: number; scheduledDate: Date }[]>> {
  const byAccount = new Map<number, { amount: number; scheduledDate: Date }[]>();
  if (accountKeys.length === 0) return byAccount;
  const rows = await em.find(
    Installment,
    {
      deletedAt: null,
      installmentPlanKey: { accountKey: { accountKey: { $in: accountKeys } }, deletedAt: null, tenantKey: { tenantKey } },
      scheduledDate: { $gte: toCalendarDate(from), $lte: toCalendarDate(to) },
      tenantKey: { tenantKey },
    },
    { populate: ['installmentPlanKey'] },
  );
  for (const row of rows) {
    const accountKey = row.installmentPlanKey.accountKey.accountKey;
    byAccount.set(accountKey, [...(byAccount.get(accountKey) ?? []), { amount: toNumber(row.amount), scheduledDate: row.scheduledDate }]);
  }
  return byAccount;
}
