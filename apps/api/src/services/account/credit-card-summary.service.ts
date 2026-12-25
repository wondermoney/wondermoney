import type { EntityManager } from '@mikro-orm/postgresql';

import { visibleAccountCond } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { AppuserAccountPosition } from '@entity/AppuserAccountPosition';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Installment } from '@entity/Installment';
import { basisPointsMatching, loadAccountOwnership, ownershipPartsOf } from '@service/household/account-ownership';
import { loadActiveMembers, type MemberFilter } from '@service/household/member-attribution';
import { accountNameOrNull } from '@utils/account-name';
import { DISPLAY_SCALE, displayScale, sumMoney, toNumber } from '@utils/money';

import { type CreditCardCycle, isInStatement, statementForDate, toCalendarDate, utcDayNumber } from './credit-card-cycle';
import { type CreditCardStatement, getCreditCardStatementHistories } from './credit-card-statement.service';

/**
 * Every credit card the viewer can see, each with the figures Home shows for it: the statement
 * counting charges today, the installments scheduled in it, and what is still owed on its closed
 * statements. One call for every card, so Home costs one request however many cards there are.
 *
 * - **Visibility** is the account's: a shared card is everyone's, a private one its owner's and the
 *   members it is shared with. The rule is in the query itself (`visibleAccountCond`), not only in
 *   the request's tenant filter, so the service never lists a card the viewer cannot open.
 * - **Member filter** (`members`): a card is listed for a member when they hold any part of it
 *   (`account-ownership.ts`: its ownership shares, else its owner, or Shared when joint), the same
 *   test net worth uses to decide whether an account counts for them. A statement is billed whole,
 *   so its figures are never split.
 * - The statement figures are the statements tab's (`getCreditCardStatementHistories`, payments
 *   allocated to the oldest statement still owing), so Home agrees with the tab to the cent.
 * - **Queries** are a fixed number however many cards there are: every card's transactions are read
 *   in one query, limited to the cards that passed the rules above.
 */

export interface CreditCardSummaryDto {
  accountKey: number;
  /** Null when the account has no name (none stored, or only spaces). */
  accountName: null | string;
  currency: string;
  /** The installments scheduled in the open statement, paid or not: their sum and how many. */
  installments: { amount: number; count: number };
  openStatement: OpenStatementSummary;
  /** What is still owed on the card's closed statements; null when every one is paid. */
  unpaid: null | UnpaidSummary;
}

export interface CreditCardSummaryInput {
  /** The viewer: whose visibility decides which cards exist. */
  appuserKey: number;
  /** Narrows the cards to the ones these members hold a part of; absent, every visible card. */
  members?: MemberFilter;
  tenantKey: number;
  today: Date;
}

/** The statement counting charges today. */
export interface OpenStatementSummary {
  /** What the statement owes so far: its charges less the payments allocated to it, oldest statement first. */
  balance: number;
  charges: number;
  dueDate: string;
  /** Payments and refunds dated in the statement's period. */
  payments: number;
  periodEnd: string;
  periodStart: string;
}

/** What is still owed across every closed statement, while anything is. */
export interface UnpaidSummary {
  /** The closed statements' balances still to pay, summed. */
  balance: number;
  /** The earliest due date among the closed statements still owing. */
  dueDate: string;
  /** How many closed statements still owe something. */
  statementCount: number;
  /** `overdue` once `dueDate` has passed; `closed` until then (the due day itself included). */
  status: 'closed' | 'overdue';
}

/**
 * The open statement, and what the closed ones still owe, from a card's whole statement history.
 * A statement is closed once its period has ended; it still owes while its status is `closed` or
 * `overdue`. The oldest such statement decides the due date, so a January statement left unpaid
 * reads as overdue even when February charged nothing.
 */
export function pickCardStatements(statements: readonly CreditCardStatement[], today: Date, scale: number = DISPLAY_SCALE): { open: CreditCardStatement | undefined; unpaid: null | UnpaidSummary } {
  const todayDay = utcDayNumber(today);
  const open = statements.find((statement) => statement.isCurrent);
  const owing = statements.filter(
    (statement) => utcDayNumber(new Date(`${statement.periodEnd}T00:00:00.000Z`)) < todayDay && (statement.status === 'closed' || statement.status === 'overdue') && statement.balance > 0,
  );
  const [oldest] = owing;
  if (!oldest) return { open, unpaid: null };
  return {
    open,
    unpaid: {
      balance: sumMoney(owing.map((statement) => statement.balance), scale),
      dueDate: oldest.dueDate,
      statementCount: owing.length,
      status: utcDayNumber(new Date(`${oldest.dueDate}T00:00:00.000Z`)) < todayDay ? 'overdue' : 'closed',
    },
  };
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

/** Every card the viewer can see under the member filter, with Home's figures for each, in their account order. */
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
  // The whole history: a payment pays the oldest statement still owing, and every closed one counts.
  const histories = await getCreditCardStatementHistories(em, {
    cards: withCycle.map(({ account, cycle, detail }) => ({ accountKey: account.accountKey, creditLimit: detail.creditLimit, currency: account.currencyKey.code, cycle })),
    tenantKey: input.tenantKey,
    today: input.today,
  });

  const summaries: CreditCardSummaryDto[] = [];
  for (const { account, open: period } of withCycle) {
    const scale = displayScale(account.currencyKey.code);
    const { open, unpaid } = pickCardStatements(histories.get(account.accountKey) ?? [], input.today, scale);
    if (!open) continue;
    const scheduled = (installments.get(account.accountKey) ?? []).filter((row) => isInStatement(period, row.scheduledDate));
    summaries.push({
      accountKey: account.accountKey,
      accountName: accountNameOrNull(account.accountName),
      currency: account.currencyKey.code,
      installments: { amount: sumMoney(scheduled.map((row) => row.amount), scale), count: scheduled.length },
      openStatement: {
        balance: open.balance,
        charges: open.charges,
        dueDate: open.dueDate,
        payments: open.payments,
        periodEnd: open.periodEnd,
        periodStart: open.periodStart,
      },
      unpaid,
    });
  }
  return summaries;
}

/** The installments of live plans on these cards scheduled between two days, by card. */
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
