import type { EntityManager, FilterQuery } from '@mikro-orm/core';

import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import { HIDDEN_FILTER, TENANT_FILTER } from '@app/database/filters/tenant-filter';
import { Currency } from '@entity/Currency';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { loadAccountAudiences } from '@service/account/account-access';
import { rateScope, resolveExchangeRate } from '@service/currency/exchange-rate';
import { liveSplitLineSql } from '@service/expense-group/expense-group-sql';
import { errorText } from '@utils/database-error';
import { getRef } from '@utils/em-helpers';
import { ConflictError, ERROR_CODE } from '@utils/errors';
import logger from '@utils/logger';
import { big, roundMoney, toNumber } from '@utils/money';

import { isIncomeCategorySql } from './category-spending';
import { TransactionAuditService } from './transaction-audit.service';
import { lockAccountsOf } from './transaction-lock';
import { recordTransferMatchOutbox } from './transfer-match-outbox';

/**
 * Income unless matched.
 *
 * Bank sync stores an incoming payment as DEPOSIT (income) and an outgoing one as PAYMENT. Only a
 * matched pair, money leaving one account of a household and the same money arriving on another, is
 * typed TRANSFER_OUT / TRANSFER_IN, which every report leaves out by default. The two rows of a pair
 * point at each other through `transferCounterpartKey`.
 *
 * ## The matching rule
 *
 * An outgoing row O and an incoming row I are a pair when:
 * - they are in the same tenant (household) and on two different accounts;
 * - both are BOOKED, not soft-deleted, not hidden, not on a deleted account, dated, and not already
 *   in a pair (a pair made before its account was deleted stays);
 * - they have the same settlement currency and the same absolute settlement amount, to the cent, or
 *   they are a pair across currencies (below);
 * - the same people can see both accounts: both shared with the household, or both private to the
 *   same members. A pair re-types both rows, so it must not turn a row one member sees into a
 *   transfer into an account only another member sees. An account no active member sees (its owner
 *   and everyone it is shared with have left) pairs with nothing: nobody is there to say the two are
 *   one person's money moving;
 * - their dates are at most {@link TRANSFER_MATCH_WINDOW_DAYS} calendar days apart;
 * - each is the other's unique closest candidate. A tie at the closest distance is ambiguous and is
 *   left unpaired. Pairs are accepted round by round, so once a row is taken a tie it was part of may
 *   resolve. The result depends only on the rows, never on the order they were read.
 *
 * ## Across currencies
 *
 * Money sent from a EUR account to a USD account leaves as one amount and arrives as another. O and I
 * in two different settlement currencies are a pair when:
 * - a rate from O's currency to I's is stored for O's date (`resolveExchangeRate`: the latest
 *   published on or before it, however old). With no rate there is no pair: a rate is never assumed;
 * - O's amount converted at that rate is within {@link transferMatchFxTolerance} of I's amount, as a
 *   fraction of I's amount. It absorbs the bank's spread on the rate and a fee taken out of the
 *   amount (2 percent by default, `TRANSFER_MATCH_FX_TOLERANCE`);
 * - the same people can see both accounts, as for an exact pair.
 *
 * Exact same-currency matches are made first, by the rule above, and only the rows they leave take
 * part in matching across currencies: a cross-currency candidate never makes an exact match
 * ambiguous. Both rows of such a pair store the rate the banks settled at (I's amount over O's) in
 * `transferExchangeRate`.
 *
 * ## Which rows take part
 *
 * - **Re-typeable**: a bank-synced row (it has a provider id) still carrying the type the sync gives
 *   its direction, DEPOSIT for money in and PAYMENT for money out, whose type no user changed. Pairing
 *   re-types it, unless its category says it is income (below).
 * - **Anchor**: a row a person typed as a transfer, unpaired: a manual row typed TRANSFER_IN /
 *   TRANSFER_OUT (a file that states its transfers, such as both sides of a YNAB or QIF transfer,
 *   imports them so), or a synced row a user re-typed so. Pairing links it but never changes its
 *   type. Two anchors pair too: both are already transfers, so the pair only links them.
 * - Never: a manual DEPOSIT or PAYMENT (the person said what it is), CARD_PAYMENT and every other
 *   type, and any row a user re-typed to something other than a transfer.
 *
 * ## Income is not a transfer
 *
 * Amount and dates alone cannot tell a transfer from a salary that happens to equal a rent paid two
 * days later from another member's shared account. So a re-typeable row in the built-in Income
 * category or one under it (`isIncomeCategory`, on its category or on any line of its split) is
 * never re-typed as a transfer, whoever or whatever categorized it ({@link incomeCategoryOf} and
 * {@link heldAsIncome}, the one place this is decided). One exception: an Income category the
 * categorizer only guessed (learned statistics, Bayes, AI; not `user_edit`, `user_mapping` or a
 * rule's `rule:<key>`; a restored row, which has no reason, goes by its category's source) gives way when the other row is an anchor: a person said that other row is a
 * transfer, which outweighs a guess. Not when that person also said the money went to a portfolio
 * or a goal that is not linked to the other row's account ({@link TransferRow.destinationAccounts}):
 * then the transfer's other half is not that row, and the deposit stays income. Every other category,
 * whoever chose it, has no say: there is no transfer category, and an own-account transfer is
 * often given one (Savings, a household's own "Transfers").
 *
 * A held row never pairs with the row it is held from, and a stored pair with a held side is
 * dissolved, which gives the salary its DEPOSIT back. Changing a row's category (one or many at
 * once, its split lines, or a rule run over existing rows) runs matching again over its dates
 * ({@link rematchTransfersAfterEdit}, bounded as under "After an edit"; once at the end of a rule
 * run), so the pair forms or dissolves at once. That run is best-effort: if it fails, the category
 * still stands and the next run catches up.
 *
 * A type is user-set when the audit log has a USER entry that changed `transactionTypeKey`: "mark as
 * transfer" and its undo (`transaction-transfer.service.ts`) write one, so a row a user marked as a
 * transfer is an anchor, and one a user marked as not a transfer never pairs and leaves any pair it
 * was in (the pair is no longer valid once either row is not typed as a transfer). A row created through
 * `createTransaction` records its type that way, so a generic CSV row, which stores the file's id
 * like a synced row, keeps the type its file gave it.
 *
 * ## Upkeep, before matching
 *
 * - A stored pair that no longer satisfies the rule (one side expired, deleted, re-amounted, no
 *   longer pointing back, across a privacy line, or a re-typed side now held as income; across
 *   currencies, also out of tolerance at the stored rate) is dissolved. So is a pair whose dates
 *   are more than {@link TRANSFER_MATCH_WINDOW_DAYS} apart when matching made it on its own (both
 *   sides synced rows whose type no person set; the bank moved a date), or when a person has just
 *   edited the date of one of its rows (a manual row's, or a date of their own on a bank's:
 *   {@link TransferRow.dateEdited}, also derived from date audits newer than the link); both rows may
 *   then pair again. A pair with a side a person typed is kept when its dates drift apart any other way (a bank date change, a later run). A
 *   synced side gets its
 *   direction's type back, unless a user set it; a manual side keeps its type. A private side is
 *   only ever changed on its own account, which no other member can see.
 * - An unpaired synced row typed TRANSFER_IN / TRANSFER_OUT is a leftover of an older sync that typed
 *   every credit TRANSFER_IN. It gets its direction's type, unless a user set it, and may then
 *   pair like any other row.
 *
 * ## After an edit
 *
 * A transaction entered by hand or confirmed from a receipt, and an amount or date edit, run
 * matching the same way, over the row's day (both its old and new day for a date edit), once the
 * change has committed and best-effort.
 *
 * A run after an edit ({@link rematchTransfersAfterEdit}) is bounded to the edited rows' calendar
 * days, never the history after them. Every row within {@link TRANSFER_MATCH_WINDOW_DAYS} of an
 * edited day may change: the edited rows and every row one of them could pair with. A row's own
 * competitors sit up to a window further out, so rows within two windows are read too, to judge
 * who is closest at the edge; they are frozen ({@link TransferRow.frozen}): they compete like any
 * row but are never paired, dissolved or re-typed, so a row at the edge stays unpaired rather
 * than paired against a row whose closer match was not read. The other half of a stored pair a
 * changeable row is in is read and may change too, wherever it is dated, since a pair dissolves
 * on both rows. Edited days whose read ranges would meet are merged into one range. When a
 * changeable row is left unpaired and its unique closest match is a frozen row, the run reads one
 * window further on every side and plans again (at most {@link MAX_RANGE_WIDENINGS} times), so it
 * pairs what a full run would. Anything outside is left for the next sync or import, which runs
 * from a start date to today.
 *
 * ## After a change of who sees an account
 *
 * Whether two accounts may pair depends on who sees each one, so a change of that (an account's
 * shares, its switch between private and shared, a member who owns or has a share in it leaving,
 * being removed, deleting their account or rejoining) can end stored pairs and allow new ones.
 * Each such change records a whole-history entry for the household in the transfer-matching outbox,
 * inside its own transaction (`transfer-audience.service.ts`), and the scheduled `transfer.match`
 * worker runs matching over the household's whole history within a minute or so. One run per
 * household: it takes in every entry of the household queued before it started, so a burst of
 * changes is one run.
 *
 * ## One run at a time
 *
 * A run that writes holds a transaction-scoped advisory lock on the household
 * ({@link lockTransferMatching}) from before it reads the rows until it commits, so two runs for
 * one household (two quick edits, an edit during a sync) take turns, and the second plans from
 * what the first wrote.
 *
 * Idempotent: a second run over the same rows finds nothing to change and writes nothing. Each change
 * is audited as SYSTEM_EDIT. With `apply: false` nothing is written and no entity is modified, so it
 * is safe inside a transaction that flushes on commit. A row with no owner cannot be audited, so it
 * is left out entirely.
 */

/**
 * How many calendar days apart the two halves of a transfer may be booked. A SEPA credit transfer
 * reaches the payee's bank by the end of the next business day (PSD2, art. 83) and an instant one in
 * seconds, so most pairs book the same day or the next. A transfer sent on a Friday, or before a
 * public holiday, can book on the receiving side on the Monday or Tuesday: three days covers a
 * weekend. A wider window mostly adds false pairs between unrelated round amounts (a 50 out and a 50
 * in a week later), which this rule would then hide from income and spending.
 */
export const TRANSFER_MATCH_WINDOW_DAYS = 3;

/**
 * How many times a run bounded to edited dates reads one window further because a changeable row's
 * closest match was frozen. Each time is one more read; a chain longer than this is rare (rows of
 * one amount every few days on alternating accounts) and waits for the next full run.
 */
const MAX_RANGE_WIDENINGS = 4;

/**
 * How far O's converted amount may be from I's amount in a pair across currencies, as a fraction of
 * I's. It has to absorb the bank's margin over the reference (ECB) rate, a fee taken out of the
 * amount, and the move between the rate the bank used during the day and the one the ECB published
 * for it. Wider would mostly add false pairs between unrelated amounts in the matching window.
 * Configurable because margins differ between banks (`TRANSFER_MATCH_FX_TOLERANCE`, at most 0.25).
 */
export const DEFAULT_TRANSFER_MATCH_FX_TOLERANCE = 0.02;
const MAX_TRANSFER_MATCH_FX_TOLERANCE = 0.25;

const DEPOSIT = 'DEPOSIT';
const PAYMENT = 'PAYMENT';
const TRANSFER_IN = 'TRANSFER_IN';
const TRANSFER_OUT = 'TRANSFER_OUT';
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Transactions per lookup by key (Income categories, user-set types). */
const KEY_LOOKUP_CHUNK = 5000;
/** Categorization reasons a person stands behind: their own edit, their merchant mapping, a household rule. */
const CHOSEN_CATEGORIZATION_REASONS = new Set(['user_edit', 'user_mapping']);
const RULE_CATEGORIZATION_PREFIX = 'rule:';
const deferredMatchingTransactions = new WeakSet<object>();

/** What the planner needs to judge pairs across currencies. Plain data and a lookup: no queries. */
export interface TransferPlanOptions {
  /** Largest accepted gap between O's converted amount and I's amount, as a fraction of I's. */
  fxTolerance: number;
  /** The stored rate from one currency to another for a calendar day, or null when none is stored. */
  rateOn(fromCurrencyKey: number, toCurrencyKey: number, day: number): null | number;
}

/** No rates: nothing pairs across currencies. */
const SAME_CURRENCY_ONLY: TransferPlanOptions = { fxTolerance: 0, rateOn: () => null };

export interface TransferPlan {
  changes: TransferRowChange[];
  pairsDissolved: number;
  pairsMatched: number;
  /**
   * A row that may change is left unpaired, and its unique closest match is frozen: reading further
   * could pair the two (a run bounded to edited dates then widens, "After an edit").
   */
  waitsOnFrozen: boolean;
}

export interface TransferReconciliationInput {
  actorType: TransactionAuditActorType;
  /** False: plan and report only. */
  apply: boolean;
  /** Only rows dated from here on, less the matching window. Omitted: the tenant's whole history. */
  from?: Date;
  /**
   * A run after an edit, bounded to the edited dates instead of `from` (which it then ignores):
   * only rows within the matching window of a range may change; rows one window further out are
   * read to judge the edge but never change ({@link TransferRow.frozen}). See "After an edit".
   */
  ranges?: readonly { from: Date; to: Date }[];
  /**
   * Rows whose date a person has just edited: a pair one of them is in dissolves once its dates
   * are more than the matching window apart, even a pair with a side a person typed.
   */
  dateEditedKeys?: readonly number[];
  /** Audit `source`. */
  source: string;
  tenantKey: number;
}

export interface TransferReconciliationResult {
  pairsDissolved: number;
  pairsMatched: number;
  /** Rows that end as DEPOSIT after being typed TRANSFER_IN. */
  retypedAsIncome: number;
  rowsChanged: number;
}

/** What the planner knows about a row. Plain data: planning never touches an entity. */
export interface TransferRow {
  /** Its account was deleted: it makes no new pair. */
  accountDeleted?: boolean;
  accountKey: null | number;
  booked: boolean;
  /** Whether its category, or a line of its split, is in the Income tree, and who put it there: {@link incomeCategoryOf}. */
  incomeCategory: IncomeCategory;
  /** Settlement amount in cents, signed. */
  cents: number;
  counterpartKey: null | number;
  currencyKey: null | number;
  explicitlyPaired?: boolean;
  /**
   * A person has just edited this row's date ({@link TransferReconciliationInput.dateEditedKeys}):
   * a pair it is in keeps only while the two rows are within the matching window.
   */
  dateEdited?: boolean;
  /** Calendar day number (UTC), or null when undated. */
  day: null | number;
  deleted: boolean;
  hidden: boolean;
  /**
   * Who may see the row's account: null for the whole household, else the account's audience (its
   * owner and the members it is shared with, `accountAudience` in `account-access.ts`).
   */
  privateTo: null | string;
  synced: boolean;
  transactionKey: number;
  /**
   * Read only to judge the rows next to it, in a run bounded to edited dates: it competes for a
   * pair like any row, but is never paired, dissolved or re-typed itself.
   */
  frozen?: boolean;
  /**
   * A person said this outgoing transfer went to a portfolio or a goal (`transferDestination*` on
   * the row): the household accounts it is linked to (the portfolio's `linkedAccountKey`, the
   * goal's account links), empty when none. Null or absent when the row names no destination, or
   * names an account.
   */
  destinationAccounts?: null | readonly number[];
  /** The stored `transferExchangeRate`. */
  transferRate: null | number;
  typeName: null | string;
  userTyped: boolean;
}

/**
 * A row's place in the Income tree: null when no category of it (nor a line of its split) is there;
 * `chosen` when a person or a rule categorized it; `guessed` when a categorizer did.
 */
export type IncomeCategory = 'chosen' | 'guessed' | null;

export interface TransferRowChange {
  counterpartKey: { from: null | number; to: null | number };
  transactionKey: number;
  transferRate: { from: null | number; to: null | number };
  typeName: { from: null | string; to: null | string };
}

/**
 * Matching that writes runs in a transaction holding this lock from before it reads the rows until
 * it commits. A caller that writes rows in its transaction before running matching in it takes the
 * lock first, so it never holds a row a running match waits for while it waits for the lock.
 */
type MatchingEntity = Awaited<ReturnType<typeof loadRows>>[number];

export async function lockTransferMatching(em: EntityManager, tenantKey: number): Promise<void> {
  if (!em.isInTransaction()) throw new Error('The transfer-matching lock is held by a transaction: call it inside one');
  await em.getConnection().execute('select pg_advisory_xact_lock(?, ?)', [ADVISORY_LOCK_NAMESPACE.TRANSFER_MATCHING, tenantKey], 'all', em.getTransactionContext());
}

/** HTTP edits give an existing matcher 250 ms, then save their changes and defer matching. */
export async function lockTransferMatchingForEdit(em: EntityManager, tenantKey: number): Promise<void> {
  try {
    await em.fork({ clear: true, keepTransactionContext: true }).transactional(async (tx) => {
      await withEditLockTimeout(tx, () => lockTransferMatching(tx, tenantKey));
    });
  } catch (error) {
    if (!isLockTimeout(error)) throw error;
    const context = em.getTransactionContext();
    if (context) deferredMatchingTransactions.add(context);
  }
}

/**
 * How long a request that links, unlinks or deletes a pair a person made waits for a matching run.
 * It can't put matching off as an ordinary edit does: the run may be about to write the same links.
 */
const PAIRING_LOCK_TIMEOUT = '2s';

/** A matching run holds the household, or a row was paired while the request waited: nothing changed, and trying again works. */
export function transferMatchingBusy(): ConflictError {
  return new ConflictError('Transfers are being matched. Try again in a moment', ERROR_CODE.TRANSFER_MATCHING_BUSY);
}

/**
 * Whether a change to the row's type, pair or life takes {@link lockTransferMatchingForPairing}. Its type
 * decides, which whoever changes the row sees, so the wait and its refusal are the same for every transfer.
 */
export const maybePaired = (row: Pick<Transaction, 'manualTransferRole' | 'transactionTypeKey'>): boolean =>
  row.manualTransferRole != null || TRANSFER_TYPES.includes(row.transactionTypeKey?.name ?? '');
export const TRANSFER_TYPES = ['TRANSFER_IN', 'TRANSFER_OUT'];

/** {@link lockTransferMatching} for a change to a pair a person made: a bounded wait, then 409 `transfer_matching_busy`. */
export async function lockTransferMatchingForPairing(em: EntityManager, tenantKey: number): Promise<void> {
  try {
    await withLockTimeout(em, PAIRING_LOCK_TIMEOUT, () => lockTransferMatching(em, tenantKey));
  } catch (error) {
    throw isLockTimeout(error) ? transferMatchingBusy() : error;
  }
}

export async function reconcileTransfers(em: EntityManager, input: TransferReconciliationInput): Promise<TransferReconciliationResult> {
  if (input.apply) {
    // The lock is held until the transaction ends: one around the planning and the writes.
    if (!em.isInTransaction()) return em.transactional((tx) => reconcileTransfers(tx, input));
    await lockTransferMatching(em, input.tenantKey);
  }
  let ranges = input.ranges ? dayRanges(input.ranges) : null;
  let { entities, plan } = await planFromStored(em, input, ranges);
  for (let widened = 0; ranges && plan.waitsOnFrozen && widened < MAX_RANGE_WIDENINGS; widened++) {
    ranges = widenRanges(ranges);
    ({ entities, plan } = await planFromStored(em, input, ranges));
  }
  const result: TransferReconciliationResult = {
    pairsDissolved: plan.pairsDissolved,
    pairsMatched: plan.pairsMatched,
    retypedAsIncome: plan.changes.filter((change) => change.typeName.from === TRANSFER_IN && change.typeName.to === DEPOSIT).length,
    rowsChanged: plan.changes.length,
  };
  if (!input.apply || plan.changes.length === 0) return result;

  const byKey = new Map(entities.map((entity) => [entity.transactionKey, entity]));
  // An edit may commit while a slow matching run is reading rates. Lock only the rows about to
  // change, then reject a plan based on their former dates before creating a newer link audit.
  // Otherwise the later link would hide that edit from the durable date-history check.
  const changedKeys = plan.changes.map((change) => change.transactionKey).sort((a, b) => a - b);
  await lockAccountsOf(em, input.tenantKey, changedKeys);
  for (let start = 0; start < changedKeys.length; start += KEY_LOOKUP_CHUNK) {
    const current = await em.getConnection().execute<{ transaction_date: Date | null; transaction_key: number }[]>(
      `select transaction_key, transaction_date from "transaction"
        where tenant_key = ? and transaction_key in (?) order by transaction_key for no key update`,
      [input.tenantKey, changedKeys.slice(start, start + KEY_LOOKUP_CHUNK)], 'all', em.getTransactionContext(),
    );
    for (const row of current) {
      const plannedDate = byKey.get(row.transaction_key)?.transactionDate?.getTime() ?? null;
      if ((row.transaction_date ? new Date(row.transaction_date).getTime() : null) !== plannedDate) throw new Error('Transaction date changed during transfer matching');
    }
  }
  const types = await loadTypes(em);
  for (const change of plan.changes) {
    if (change.typeName.to !== null && change.typeName.to !== change.typeName.from && !types.has(change.typeName.to)) throw new Error(`Transaction type ${change.typeName.to} not found`);
  }
  // The counterpart column is unique, so every link that changes is cleared, and flushed, before any
  // new one is written: a row moving from one pair to another is released first.
  const relinked = plan.changes.filter((change) => change.counterpartKey.from !== null && change.counterpartKey.from !== change.counterpartKey.to);
  if (relinked.length > 0) {
    for (const change of relinked) {
      const entity = byKey.get(change.transactionKey);
      if (entity) {
        entity.transferCounterpartKey = undefined;
        entity.manualTransferRole = undefined;
      }
    }
    await em.flush();
  }
  for (const change of plan.changes) {
    const entity = byKey.get(change.transactionKey);
    if (!entity) continue;
    const audit: Record<string, { from: unknown; to: unknown }> = {};
    if (change.typeName.from !== change.typeName.to) {
      entity.transactionTypeKey = change.typeName.to === null ? undefined : types.get(change.typeName.to);
      audit['transactionTypeKey'] = change.typeName;
    }
    if (change.counterpartKey.from !== change.counterpartKey.to) {
      entity.transferCounterpartKey = change.counterpartKey.to === null ? undefined : getRef(em, Transaction, change.counterpartKey.to);
      audit['transferCounterpartKey'] = change.counterpartKey;
    }
    if (change.transferRate.from !== change.transferRate.to) {
      entity.transferExchangeRate = change.transferRate.to;
      audit['transferExchangeRate'] = change.transferRate;
    }
    await TransactionAuditService.log(em, {
      accountKey: entity.accountKey?.accountKey ?? null,
      actorType: input.actorType,
      appuserKey: entity.appuserKey?.appuserKey ?? 0,
      changes: audit,
      eventType: TransactionAuditEventType.SYSTEM_EDIT,
      source: input.source,
      tenantKey: input.tenantKey,
      transactionKey: entity.transactionKey,
    }, { flush: false });
  }
  await em.flush();
  return result;
}

function isLockTimeout(error: unknown): boolean {
  const value = error as null | { cause?: unknown; code?: string };
  return value?.code === '55P03' || (value?.cause != null && isLockTimeout(value.cause));
}

function withEditLockTimeout<T>(em: EntityManager, run: () => Promise<T>): Promise<T> {
  return withLockTimeout(em, '250ms', run);
}

async function withLockTimeout<T>(em: EntityManager, timeout: string, run: () => Promise<T>): Promise<T> {
  const connection = em.getConnection();
  const context = em.getTransactionContext();
  const [previous] = await connection.execute<{ timeout: string }[]>("select current_setting('lock_timeout') as timeout", [], 'all', context);
  await connection.execute("select set_config('lock_timeout', ?, true)", [timeout], 'all', context);
  const result = await run();
  await connection.execute("select set_config('lock_timeout', ?, true)", [previous?.timeout ?? '0'], 'all', context);
  return result;
}

/** Read the rows a run takes part with, bounded to `ranges` when given, and plan. */
async function planFromStored(em: EntityManager, input: TransferReconciliationInput, ranges: DayRange[] | null): Promise<{ entities: MatchingEntity[]; plan: TransferPlan }> {
  // A row with no owner cannot be audited, so it is never changed (and never pairs).
  const entities = (await loadRows(em, input, ranges)).filter((entity) => entity.appuserKey != null);
  const userTyped = await loadUserTypedKeys(em, input.tenantKey, entities.map((entity) => entity.transactionKey));
  const audiences = await loadAccountAudiences(em, entities.flatMap((entity) => (entity.accountKey ? [entity.accountKey.accountKey] : [])));
  // Only a row pairing would re-type can be held as income.
  const inIncome = await loadIncomeCategorized(em, input.tenantKey, entities.filter((entity) => isSyncedEntity(entity) && !userTyped.has(entity.transactionKey)).map((entity) => entity.transactionKey));
  const linkedAccounts = await loadDestinationLinks(em, input.tenantKey, entities);
  const dateEdited = await loadDateEditedKeys(em, input.tenantKey, entities.filter((entity) => entity.transferCounterpartKey != null).map((entity) => entity.transactionKey));
  for (const key of input.dateEditedKeys ?? []) dateEdited.add(key);
  const rows = entities.map((entity) => ({ ...toTransferRow(entity, { audiences, inIncome, linkedAccounts, userTyped }), dateEdited: dateEdited.has(entity.transactionKey) }));
  if (ranges) freezeOutside(rows, ranges);
  const plan = planTransfers(rows, { fxTolerance: transferMatchFxTolerance(), rateOn: await loadRates(em, rows, input.tenantKey) });
  return { entities, plan };
}

/**
 * Run matching again after an edit that can decide whether rows pair (a category moving into or
 * out of Income, a new amount or date, a transaction entered by hand or from a receipt), bounded to
 * the edited rows' dates (see "After an edit" in the header). `dateEditedKeys` names the rows whose
 * date a person edited, whose pairs end once their dates are more than the window apart.
 * Undated rows never pair, so with no date there is nothing to do.
 *
 * Best-effort, like matching after a sync or a statement import: the edit has already been saved,
 * so a failure is logged and returns null, and the next run (a sync, an import, another edit)
 * matches again. Failed runs are saved in the durable outbox for the scheduled worker to retry.
 * Advisory and row lock waits in this matching transaction are capped at 250 ms.
 * It runs on its own fork, with a fresh identity map, in its own database
 * transaction, or a savepoint of the caller's: a failure rolls back only the matching and leaves
 * nothing half-applied on the caller's entities. So the caller's copies of the rows do not see
 * what matching changed; a caller that answers with a row's type reads it again.
 */
export async function rematchTransfersAfterEdit(em: EntityManager, input: { dateEditedKeys?: readonly number[]; dates: readonly (Date | null | undefined)[]; tenantKey: number }): Promise<null | TransferReconciliationResult> {
  const dates = input.dates.flatMap((date) => (date && Number.isFinite(new Date(date).getTime()) ? [new Date(date)] : []));
  if (dates.length === 0) return null;
  const ranges = dates.map((date) => ({ from: date, to: date }));
  const context = em.getTransactionContext();
  if (context && deferredMatchingTransactions.has(context)) {
    await queueTransferRematch(em, input.tenantKey, dates);
    return null;
  }
  try {
    return await em.fork({ clear: true, keepTransactionContext: true }).transactional((tx) => withEditLockTimeout(tx, () => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYSTEM, apply: true, dateEditedKeys: input.dateEditedKeys, ranges, source: 'transfer-matching', tenantKey: input.tenantKey })));
  } catch (error) {
    await queueTransferRematch(em, input.tenantKey, dates);
    const days = dayRanges(ranges);
    logger.warn({ error: errorText(error), firstDay: days[0]?.first, lastDay: days.at(-1)?.last, tenantKey: input.tenantKey }, 'Transfer matching after an edit failed');
    return null;
  }
}

/**
 * A transactional outbox: the scheduled transfer.match worker drains these operations, even when
 * pg-boss is unavailable during the edit. A savepoint failure leaves the caller's edit intact;
 * the queued days commit with it. Delayed runs derive date intent from audit history, not stale keys.
 */
async function queueTransferRematch(em: EntityManager, tenantKey: number, dates: readonly Date[]): Promise<void> {
  try {
    await em.fork({ clear: true, keepTransactionContext: true }).transactional((pending) => withEditLockTimeout(pending, () => recordTransferMatchOutbox(pending, tenantKey, {
      days: [...new Set(dates.map((date) => Math.floor(date.getTime() / MS_PER_DAY)))],
    })));
  } catch (error) {
    logger.error({ error, tenantKey }, 'Could not record deferred transfer matching');
  }
}

/** The cross-currency tolerance from `TRANSFER_MATCH_FX_TOLERANCE` (validated at boot), or the default. */
export function transferMatchFxTolerance(value = process.env['TRANSFER_MATCH_FX_TOLERANCE']): number {
  const parsed = value?.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_TRANSFER_MATCH_FX_TOLERANCE ? parsed : DEFAULT_TRANSFER_MATCH_FX_TOLERANCE;
}

/**
 * The whole decision, over plain rows: which pairs to dissolve, which leftovers to re-type and which
 * pairs to form. Returns one change per row whose type, counterpart or rate differs from what is stored.
 */
export function planTransfers(rows: TransferRow[], options: TransferPlanOptions = SAME_CURRENCY_ONLY): TransferPlan {
  const state = new Map(rows.map((row) => [row.transactionKey, { ...row }]));
  let pairsDissolved = 0;

  // 1. Dissolve stored pairs that no longer satisfy the rule. A pair that does keeps (or gets back)
  // the rate it implies.
  for (const row of [...state.values()].sort(byKey)) {
    if (row.counterpartKey === null || row.frozen) continue;
    const partner = state.get(row.counterpartKey);
    if (partner && isValidPair(row, partner, options)) {
      row.transferRate = pairRate(row, partner);
      continue;
    }
    if (partner?.counterpartKey === row.transactionKey) {
      partner.counterpartKey = null;
      partner.typeName = restoredType(partner);
    }
    row.counterpartKey = null;
    row.typeName = restoredType(row);
    pairsDissolved += 1;
  }

  // 2. Leftover unpaired synced transfers get their direction's type; no unpaired row keeps a rate.
  for (const row of state.values()) {
    if (row.frozen) continue;
    if (row.counterpartKey === null && row.synced && !row.userTyped && (row.typeName === TRANSFER_IN || row.typeName === TRANSFER_OUT)) row.typeName = defaultSyncedType(row.cents);
    if (row.counterpartKey === null) row.transferRate = null;
  }

  // 3. Match.
  const { pairs, waitsOnFrozen } = matchPairs([...state.values()].filter(isCandidate), options);
  for (const [outgoing, incoming] of pairs) {
    outgoing.counterpartKey = incoming.transactionKey;
    incoming.counterpartKey = outgoing.transactionKey;
    outgoing.transferRate = pairRate(outgoing, incoming);
    incoming.transferRate = outgoing.transferRate;
    if (isRetypeable(outgoing)) outgoing.typeName = TRANSFER_OUT;
    if (isRetypeable(incoming)) incoming.typeName = TRANSFER_IN;
  }

  const changes: TransferRowChange[] = [];
  for (const original of [...rows].sort(byKey)) {
    const next = state.get(original.transactionKey);
    if (!next || (next.typeName === original.typeName && next.counterpartKey === original.counterpartKey && next.transferRate === original.transferRate)) continue;
    changes.push({
      counterpartKey: { from: original.counterpartKey, to: next.counterpartKey },
      transactionKey: original.transactionKey,
      transferRate: { from: original.transferRate, to: next.transferRate },
      typeName: { from: original.typeName, to: next.typeName },
    });
  }
  return { changes, pairsDissolved, pairsMatched: pairs.length, waitsOnFrozen };
}

/**
 * Which rates to resolve before planning: one per currency pair and outgoing day, for every two rows
 * that could be judged across currencies (within the window, or a stored pair). A superset of what
 * the planner asks for, since upkeep can free a row to pair again.
 */
function rateLookups(rows: TransferRow[]): { day: number; fromCurrencyKey: number; toCurrencyKey: number }[] {
  const lookups = new Map<string, { day: number; fromCurrencyKey: number; toCurrencyKey: number }>();
  const add = (out: TransferRow, into: TransferRow) => {
    if (out.currencyKey === null || into.currencyKey === null || out.currencyKey === into.currencyKey || out.day === null) return;
    lookups.set(`${out.currencyKey}>${into.currencyKey}@${out.day}`, { day: out.day, fromCurrencyKey: out.currencyKey, toCurrencyKey: into.currencyKey });
  };
  const live = rows.filter((row) => row.booked && !row.deleted && row.day !== null && row.accountKey !== null && row.cents !== 0);
  const incoming = live.filter((row) => row.cents > 0);
  for (const out of live) {
    if (out.cents > 0) continue;
    for (const into of incoming) {
      if (into.accountKey !== out.accountKey && Math.abs((into.day ?? 0) - (out.day ?? 0)) <= TRANSFER_MATCH_WINDOW_DAYS) add(out, into);
    }
  }
  const byKeyMap = new Map(rows.map((row) => [row.transactionKey, row]));
  for (const row of rows) {
    const partner = row.counterpartKey === null ? undefined : byKeyMap.get(row.counterpartKey);
    if (partner && row.cents < 0 && partner.cents > 0) add(row, partner);
  }
  return [...lookups.values()];
}

/** Edited calendar days, as UTC day numbers: `first` to `last`, both included. */
interface DayRange {
  first: number;
  last: number;
}

/** A date's calendar day, as a UTC day number. */
export function dayOf(date: Date): number {
  return Math.floor(new Date(date).getTime() / MS_PER_DAY);
}

/**
 * The ranges as day numbers, sorted, two ranges merged when the rows read around them would meet
 * (at most four windows apart): fewer, wider reads, and no row both changeable and frozen.
 */
function dayRanges(ranges: readonly { from: Date; to: Date }[]): DayRange[] {
  return mergeRanges(ranges
    .map((range) => ({ first: dayOf(range.from), last: dayOf(range.to) }))
    .map((range) => (range.first <= range.last ? range : { first: range.last, last: range.first })));
}

/** Sorted, two ranges merged when the rows read around them would meet (at most four windows apart). */
function mergeRanges(ranges: readonly DayRange[]): DayRange[] {
  const days = [...ranges].sort((a, b) => a.first - b.first);
  const merged: DayRange[] = [];
  for (const range of days) {
    const previous = merged.at(-1);
    if (previous && range.first - previous.last <= 4 * TRANSFER_MATCH_WINDOW_DAYS) previous.last = Math.max(previous.last, range.last);
    else merged.push({ ...range });
  }
  return merged;
}

/** Each range one window wider on both sides, merged again. */
function widenRanges(ranges: readonly DayRange[]): DayRange[] {
  return mergeRanges(ranges.map((range) => ({ first: range.first - TRANSFER_MATCH_WINDOW_DAYS, last: range.last + TRANSFER_MATCH_WINDOW_DAYS })));
}

/**
 * In a bounded run, freeze every row but those that may change: the rows within the window of a
 * range, and the other half of any stored pair one of them is in (a pair dissolves on both rows,
 * wherever the other is dated). Rows a window further out stay as context only.
 */
function freezeOutside(rows: TransferRow[], ranges: readonly DayRange[]): void {
  const inWindow = (day: null | number) => day !== null && ranges.some((range) => day >= range.first - TRANSFER_MATCH_WINDOW_DAYS && day <= range.last + TRANSFER_MATCH_WINDOW_DAYS);
  // Each row with every row it is linked to, either way: a link need not point back.
  const linked = new Map<number, TransferRow[]>();
  const link = (from: number, to: TransferRow) => linked.set(from, [...(linked.get(from) ?? []), to]);
  const byKeyMap = new Map(rows.map((row) => [row.transactionKey, row]));
  for (const row of rows) {
    const partner = row.counterpartKey === null ? undefined : byKeyMap.get(row.counterpartKey);
    if (partner) { link(row.transactionKey, partner); link(partner.transactionKey, row); }
  }
  const live = new Set<number>();
  const pending = rows.filter((row) => inWindow(row.day));
  for (let row = pending.pop(); row; row = pending.pop()) {
    if (live.has(row.transactionKey)) continue;
    live.add(row.transactionKey);
    pending.push(...(linked.get(row.transactionKey) ?? []));
  }
  for (const row of rows) row.frozen = !live.has(row.transactionKey);
}

/** Orders rows by key, so a plan never depends on the order rows were read in. */
function byKey(a: TransferRow, b: TransferRow) {
  return a.transactionKey - b.transactionKey;
}

/** The type the sync gives a row of this direction. */
function defaultSyncedType(cents: number): string {
  return cents < 0 ? PAYMENT : DEPOSIT;
}

function isCandidate(row: TransferRow): boolean {
  if (row.counterpartKey !== null || !row.booked || row.deleted || row.hidden || row.day === null || row.cents === 0) return false;
  if (row.accountKey === null || row.accountDeleted || row.currencyKey === null) return false;
  return isRetypeable(row) || isAnchor(row);
}

/**
 * Who put a row in the Income tree, from its `categorizationReason`: a person (`user_edit`, or
 * `user_mapping`, their own merchant mapping) or a household rule (`rule:<key>`) chose it; any other
 * reason is a categorizer's guess. A row with no reason, as a restore leaves it, goes by what its
 * Income category itself says (`setBy`, {@link loadIncomeCategorized}); undefined: it is in none.
 */
export function incomeCategoryOf(setBy: 'chosen' | 'guessed' | undefined, categorizationReason: null | string | undefined): IncomeCategory {
  if (setBy === undefined) return null;
  if (categorizationReason == null) return setBy;
  return CHOSEN_CATEGORIZATION_REASONS.has(categorizationReason) || categorizationReason.startsWith(RULE_CATEGORIZATION_PREFIX) ? 'chosen' : 'guessed';
}

/**
 * Of these transactions of the tenant, the ones a person or a rule put in the Income tree. Such a
 * deposit is never a transfer's other half, whoever pairs it: matching ({@link heldAsIncome}) or a
 * person adding the incoming side (`manual-transfer.service.ts`), who named the payment, not it.
 */
export async function loadChosenAsIncome(em: EntityManager, tenantKey: number, rows: readonly Pick<Transaction, 'categorizationReason' | 'transactionKey'>[]): Promise<Set<number>> {
  const inIncome = await loadIncomeCategorized(em, tenantKey, rows.map((row) => row.transactionKey));
  return new Set(rows.filter((row) => incomeCategoryOf(inIncome.get(row.transactionKey), row.categorizationReason) === 'chosen').map((row) => row.transactionKey));
}

/** A synced row still carrying the sync's type for its direction, which no user changed: pairing re-types it. */
function isRetypeable(row: TransferRow): boolean {
  if (!row.synced || row.userTyped) return false;
  return row.cents > 0 ? row.typeName === DEPOSIT : row.typeName === PAYMENT;
}

/**
 * Whether `row`'s Income category keeps it out of a pair with `partner`: it is a row pairing would
 * re-type (synced, type not user-set) and is in the Income tree, unless that was only a guess and
 * `partner` is a row a person typed as a transfer, naming no portfolio or goal that `row`'s account
 * is not linked to. Judges a candidate pair and a stored one alike.
 */
function heldAsIncome(row: TransferRow, partner: TransferRow): boolean {
  if (!row.synced || row.userTyped || row.incomeCategory === null) return false;
  return row.incomeCategory === 'chosen' || !isAnchor(partner) || !mayLandOn(partner, row);
}

/** Whether a person-typed transfer may be the other half of `row`: it names no portfolio or goal, or one linked to `row`'s account. */
function mayLandOn(transfer: TransferRow, row: TransferRow): boolean {
  return transfer.destinationAccounts == null || (row.accountKey !== null && transfer.destinationAccounts.includes(row.accountKey));
}

/** Whether neither row's Income category keeps the two apart. */
function incomeAllowsPair(a: TransferRow, b: TransferRow): boolean {
  return !heldAsIncome(a, b) && !heldAsIncome(b, a);
}

/** A row a person typed as a transfer: a manual one, or a synced one a user re-typed. */
function isAnchor(row: TransferRow): boolean {
  if (row.synced && !row.userTyped) return false;
  return row.cents > 0 ? row.typeName === TRANSFER_IN : row.typeName === TRANSFER_OUT;
}

function isTransferType(row: TransferRow): boolean {
  return row.typeName === TRANSFER_IN || row.typeName === TRANSFER_OUT;
}

function isValidPair(row: TransferRow, partner: TransferRow, options: TransferPlanOptions): boolean {
  // A pair the person saved together is not an inference from its date, visibility or FX rate.
  // Never apply that exception to inferred pairs or to a third transaction.
  if (row.explicitlyPaired && partner.explicitlyPaired) {
    return partner.counterpartKey === row.transactionKey && !row.deleted && !partner.deleted
      && isTransferType(row) && isTransferType(partner) && row.cents * Math.sign(partner.cents) < 0;
  }
  // Pairing types both rows as transfers; a row a user has since re-typed as something else
  // (PATCH /transaction/:id, "not a transfer") has left the pair.
  const linked = partner.counterpartKey === row.transactionKey
    && isTransferType(row) && isTransferType(partner)
    && row.booked && partner.booked && !row.deleted && !partner.deleted
    && row.cents !== 0
    && row.currencyKey !== null && partner.currencyKey !== null
    && row.accountKey !== partner.accountKey
    && sameVisibility(row, partner)
    && incomeAllowsPair(row, partner)
    && (withinWindow(row, partner) || !(madeByMatching(row, partner) || row.dateEdited === true || partner.dateEdited === true));
  if (!linked) return false;
  if (row.currencyKey === partner.currencyKey) return row.cents === -partner.cents;
  if (Math.sign(row.cents) === Math.sign(partner.cents)) return false;
  return row.cents < 0 ? acceptsAcrossCurrencies(row, partner, options) : acceptsAcrossCurrencies(partner, row, options);
}

/** A pair matching made on its own: both rows synced, and no person set the type of either. */
function madeByMatching(a: TransferRow, b: TransferRow): boolean {
  return a.synced && !a.userTyped && b.synced && !b.userTyped;
}

/** Whether both rows are dated at most {@link TRANSFER_MATCH_WINDOW_DAYS} apart. */
function withinWindow(a: TransferRow, b: TransferRow): boolean {
  return a.day !== null && b.day !== null && Math.abs(a.day - b.day) <= TRANSFER_MATCH_WINDOW_DAYS;
}

/**
 * Whether the same people can see both accounts: both shared, or both private and seen by exactly
 * the same members, at least one. A private account no active member sees (`''`) pairs with nothing.
 */
function sameVisibility(a: TransferRow, b: TransferRow): boolean {
  return a.privateTo === b.privateTo && a.privateTo !== '';
}

/**
 * Whether O and I, in two different currencies, are the same money: O converted at the stored rate
 * for its day is within the tolerance of I, and the same people can see both accounts.
 */
function acceptsAcrossCurrencies(out: TransferRow, into: TransferRow, options: TransferPlanOptions): boolean {
  if (out.currencyKey === null || into.currencyKey === null || out.currencyKey === into.currencyKey || out.day === null) return false;
  if (out.cents >= 0 || into.cents <= 0 || !sameVisibility(out, into)) return false;
  const rate = options.rateOn(out.currencyKey, into.currencyKey, out.day);
  if (rate === null || !(rate > 0)) return false;
  return withinFxTolerance(big(-out.cents).times(rate), into.cents, options.fxTolerance);
}

/** Whether what an outgoing amount converts to is close enough to `received` to be the same money, as a fraction of `received`. */
export function withinFxTolerance(converted: Parameters<typeof big>[0], received: number, tolerance = transferMatchFxTolerance()): boolean {
  return big(converted).minus(received).abs().lte(big(received).times(tolerance));
}

/** The rate a pair implies (I's amount over O's), or null for a same-currency pair. */
function pairRate(row: TransferRow, partner: TransferRow): null | number {
  if (row.currencyKey === partner.currencyKey) return null;
  const [out, into] = row.cents < 0 ? [row, partner] : [partner, row];
  return toNumber(big(into.cents).div(-out.cents), 8);
}

/** A row leaving a pair: a synced row gets its direction's type back, unless a user set it. */
function restoredType(row: TransferRow): null | string {
  return row.synced && !row.userTyped ? defaultSyncedType(row.cents) : row.typeName;
}

/** The tenant's rows that can take part, from `from` on less the window, and the other half of every stored pair among them. */
interface DestinationLinks {
  goals: ReadonlyMap<number, number[]>;
  portfolios: ReadonlyMap<number, number[]>;
}

async function loadRows(em: EntityManager, input: TransferReconciliationInput, ranges: DayRange[] | null) {
  const typed: FilterQuery<Transaction> = {
    $or: [
      { transactionTypeKey: { name: { $in: [DEPOSIT, PAYMENT, TRANSFER_IN, TRANSFER_OUT] } } },
      { transferCounterpartKey: { $ne: null } },
    ],
  };
  // Bounded: each range with its window to change and a second window read around it.
  const dated: FilterQuery<Transaction> = ranges
    ? { $or: ranges.map((range) => ({ transactionDate: { $gte: new Date((range.first - 2 * TRANSFER_MATCH_WINDOW_DAYS) * MS_PER_DAY), $lt: new Date((range.last + 2 * TRANSFER_MATCH_WINDOW_DAYS + 1) * MS_PER_DAY) } })) }
    : input.from ? { transactionDate: { $gte: new Date(input.from.getTime() - TRANSFER_MATCH_WINDOW_DAYS * MS_PER_DAY) } } : {};
  const where: FilterQuery<Transaction> = {
    $and: [typed, dated],
    deletedAt: undefined,
    tenantKey: getRef(em, Tenant, input.tenantKey),
  };
  // The household is stated above, and its rows are read whole, whoever's request this runs in: under a
  // member's view a pair with a side on an account they cannot see would look unlinked, and be broken.
  // Hidden rows are read too: a hidden row in a pair stays in it (hiding changes where a row shows,
  // not what it is); it just never forms a new one.
  // A plan compares the whole candidate set. Load just the facts it needs (and the
  // owner for the audit), leaving descriptions, bank metadata and balances out.
  const options = {
    fields: [
      'accountKey.accountKey', 'accountKey.deletedAt', 'accountKey.isPrivate', 'appuserKey', 'categorizationReason', 'deletedAt',
      'enableBankingTransactionId', 'hidden', 'manualTransferRole', 'nordigenInternalTransactionId', 'settlementAmount', 'settlementCurrencyKey',
      'transactionDate', 'transactionKey', 'transactionStatusKey.name', 'transactionTypeKey.name', 'transferCounterpartKey',
      'transferDestinationGoalKey', 'transferDestinationPortfolioKey', 'transferExchangeRate',
    ] as const,
    filters: { [HIDDEN_FILTER]: false, [TENANT_FILTER]: false },
    populate: ['accountKey', 'transactionStatusKey', 'transactionTypeKey'] as const,
  };
  const rows = await em.find(Transaction, where, options);
  // The other half of a stored pair may sit outside the date range, or be soft-deleted: read it too,
  // so a pair is judged on both rows.
  const loaded = new Set(rows.map((row) => row.transactionKey));
  const missing = [...new Set(rows.flatMap((row) => { const key = row.transferCounterpartKey?.transactionKey; return key != null && !loaded.has(key) ? [key] : []; }))];
  if (missing.length === 0) return rows;
  const partners = await em.find(Transaction, { tenantKey: getRef(em, Tenant, input.tenantKey), transactionKey: { $in: missing } }, options);
  return [...rows, ...partners];
}

/**
 * The accounts each portfolio and goal these rows name as a destination is linked to: a live
 * portfolio's `linked_account_key`, a live goal's live account links. Only the tenant's own
 * portfolios, goals and links count. Keys only: no entity enters the unit of work.
 */
async function loadDestinationLinks(em: EntityManager, tenantKey: number, entities: readonly MatchingEntity[]): Promise<DestinationLinks> {
  const portfolioKeys = [...new Set(entities.flatMap((entity) => { const key = entity.transferDestinationPortfolioKey?.portfolioKey; return key == null ? [] : [key]; }))];
  const goalKeys = [...new Set(entities.flatMap((entity) => { const key = entity.transferDestinationGoalKey?.goalKey; return key == null ? [] : [key]; }))];
  const collect = (rows: { account_key: number; owner_key: number }[]) => {
    const found = new Map<number, number[]>();
    for (const row of rows) found.set(row.owner_key, [...(found.get(row.owner_key) ?? []), row.account_key]);
    return found;
  };
  const portfolios = portfolioKeys.length === 0 ? [] : (await em.getConnection().execute(
    `select p.portfolio_key as owner_key, p.linked_account_key as account_key
       from "portfolio" p
      where p.tenant_key = ? and p.deleted_at is null and p.linked_account_key is not null and p.portfolio_key in (?)`,
    [tenantKey, portfolioKeys],
    'all',
    em.getTransactionContext(),
  )) as { account_key: number; owner_key: number }[];
  const goals = goalKeys.length === 0 ? [] : (await em.getConnection().execute(
    `select link.goal_key as owner_key, link.account_key
       from "goal_account_link" link
       join "goal" g on g.goal_key = link.goal_key and g.tenant_key = ? and g.deleted_at is null
      where link.tenant_key = ? and link.deleted_at is null and link.goal_key in (?)`,
    [tenantKey, tenantKey, goalKeys],
    'all',
    em.getTransactionContext(),
  )) as { account_key: number; owner_key: number }[];
  return { goals: collect(goals), portfolios: collect(portfolios) };
}

/**
 * Which of these transactions of the tenant are in the Income tree: their category, or a live line
 * of their split, is the Income category or one under it. A soft-deleted category does not count.
 * With each, whether what put it there was set by a person or a rule: the category's `source`, and
 * any split line, which only a person makes.
 * Scoped to the tenant on every table, and read in chunks to stay well under the bind-parameter
 * limit on a whole history. Returns keys only: no entity enters the unit of work.
 */
async function loadIncomeCategorized(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<Map<number, 'chosen' | 'guessed'>> {
  const found = new Map<number, 'chosen' | 'guessed'>();
  for (let start = 0; start < transactionKeys.length; start += KEY_LOOKUP_CHUNK) {
    const keys = transactionKeys.slice(start, start + KEY_LOOKUP_CHUNK);
    const rows = (await em.getConnection().execute(
      `select line.transaction_key, bool_or(line.chosen) as chosen
         from (
           select assignment.transaction_key, assignment.category_key, assignment.source in ('manual', 'rule', 'user') as chosen
             from "appuser_transaction_category" assignment
            where assignment.deleted_at is null and assignment.transaction_key in (?)
           union all
           select split.transaction_key, split.category_key, true as chosen
             from "transaction_split" split
            where ${liveSplitLineSql('split')} and split.tenant_key = ? and split.transaction_key in (?)
         ) line
         join "transaction" t on t.transaction_key = line.transaction_key and t.tenant_key = ?
         join "category" c on c.category_key = line.category_key and c.deleted_at is null
          and (c.tenant_key is null or c.tenant_key = ?)
        where ${isIncomeCategorySql('c')}
        group by line.transaction_key`,
      [keys, tenantKey, keys, tenantKey, tenantKey],
      'all',
      em.getTransactionContext(),
    )) as { chosen: boolean; transaction_key: number }[];
    for (const row of rows) found.set(row.transaction_key, row.chosen ? 'chosen' : 'guessed');
  }
  return found;
}

async function loadTypes(em: EntityManager): Promise<Map<string, TransactionType>> {
  const types = await em.find(TransactionType, { name: { $in: [DEPOSIT, PAYMENT, TRANSFER_IN, TRANSFER_OUT] } });
  return new Map(types.map((type) => [type.name, type]));
}

/**
 * Mutual-unique-closest matching, round by round. Returns the [outgoing, incoming] pairs, and
 * whether a row that may change is left with a frozen row as its unique closest match.
 */
function matchPairs(candidates: TransferRow[], options: TransferPlanOptions): { pairs: [TransferRow, TransferRow][]; waitsOnFrozen: boolean } {
  const incoming = candidates.filter((row) => row.cents > 0).sort(byKey);
  const outgoing = candidates.filter((row) => row.cents < 0).sort(byKey);
  const edges = new Map<number, { distance: number; exact: boolean; other: TransferRow }[]>();
  const addEdge = (row: TransferRow, other: TransferRow, distance: number, exact: boolean) => { const list = edges.get(row.transactionKey) ?? []; list.push({ distance, exact, other }); edges.set(row.transactionKey, list); };
  for (const out of outgoing) {
    for (const into of incoming) {
      if (into.accountKey === out.accountKey || !incomeAllowsPair(out, into)) continue;
      const distance = Math.abs((into.day ?? 0) - (out.day ?? 0));
      if (distance > TRANSFER_MATCH_WINDOW_DAYS) continue;
      const exact = into.currencyKey === out.currencyKey;
      if (exact ? into.cents !== -out.cents || !sameVisibility(out, into) : !acceptsAcrossCurrencies(out, into, options)) continue;
      addEdge(out, into, distance, exact);
      addEdge(into, out, distance, exact);
    }
  }

  const taken = new Set<number>();
  const closest = (row: TransferRow, exactOnly: boolean): null | TransferRow => {
    const open = (edges.get(row.transactionKey) ?? []).filter((edge) => (edge.exact || !exactOnly) && !taken.has(edge.other.transactionKey));
    if (open.length === 0) return null;
    const best = Math.min(...open.map((edge) => edge.distance));
    const atBest = open.filter((edge) => edge.distance === best);
    return atBest.length === 1 ? atBest[0]?.other ?? null : null;
  };

  // Exact matches first, until none is left; then, over the rows they leave, every match.
  const pairs: [TransferRow, TransferRow][] = [];
  for (const exactOnly of [true, false]) {
    for (;;) {
      const round: [TransferRow, TransferRow][] = [];
      for (const out of outgoing) {
        if (taken.has(out.transactionKey)) continue;
        const into = closest(out, exactOnly);
        // A frozen row takes part in judging who is closest, but never pairs.
        if (into && closest(into, exactOnly) === out && !out.frozen && !into.frozen) round.push([out, into]);
      }
      if (round.length === 0) break;
      for (const [out, into] of round) { taken.add(out.transactionKey); taken.add(into.transactionKey); pairs.push([out, into]); }
    }
  }
  const waitsOnFrozen = candidates.some((row) => !row.frozen && !taken.has(row.transactionKey) && (closest(row, true) ?? closest(row, false))?.frozen === true);
  return { pairs, waitsOnFrozen };
}

/** What {@link toTransferRow} reads besides the entity. */
interface RowContext {
  audiences: ReadonlyMap<number, string>;
  /** The rows in the Income tree ({@link loadIncomeCategorized}). */
  inIncome: ReadonlyMap<number, 'chosen' | 'guessed'>;
  /** The accounts each named portfolio and goal is linked to ({@link loadDestinationLinks}). */
  linkedAccounts: DestinationLinks;
  userTyped: ReadonlySet<number>;
}

/**
 * Every rate the planner may ask for, resolved once each through {@link resolveExchangeRate}. A
 * provisional (old) rate is used as it is; a missing one stays null, so that pair is never made.
 * The household's own exchange-rate overrides count, as they do for every other conversion.
 */
async function loadRates(em: EntityManager, rows: TransferRow[], tenantKey: number): Promise<TransferPlanOptions['rateOn']> {
  const rates = new Map<string, null | number>();
  const scope = rateScope(tenantKey);
  for (const lookup of rateLookups(rows)) {
    const resolved = await resolveExchangeRate(em, getRef(em, Currency, lookup.fromCurrencyKey), getRef(em, Currency, lookup.toCurrencyKey), new Date(lookup.day * MS_PER_DAY), scope);
    rates.set(`${lookup.fromCurrencyKey}>${lookup.toCurrencyKey}@${lookup.day}`, resolved?.rate ?? null);
  }
  return (fromCurrencyKey, toCurrencyKey, day) => rates.get(`${fromCurrencyKey}>${toCurrencyKey}@${day}`) ?? null;
}

/** Whether the bank sync stored the row: it carries a provider id. */
function isSyncedEntity(entity: MatchingEntity): boolean {
  return entity.enableBankingTransactionId != null || entity.nordigenInternalTransactionId != null;
}

/**
 * Which of these transactions of the tenant had their type changed by a user, by the audit log:
 * USER entries whose `changes` carry `transactionTypeKey`, filtered in SQL and only for the rows
 * read, in chunks.
 */
async function loadUserTypedKeys(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<Set<number>> {
  const found = new Set<number>();
  for (let start = 0; start < transactionKeys.length; start += KEY_LOOKUP_CHUNK) {
    const keys = transactionKeys.slice(start, start + KEY_LOOKUP_CHUNK);
    const rows = (await em.getConnection().execute(
      `select distinct audit.transaction_key
         from "transaction_audit_log" audit
        where audit.tenant_key = ? and audit.actor_type = ? and audit.transaction_key in (?)
          and audit.changes -> 'transactionTypeKey' is not null`,
      [tenantKey, TransactionAuditActorType.USER, keys],
      'all',
      em.getTransactionContext(),
    )) as { transaction_key: number }[];
    for (const row of rows) found.add(row.transaction_key);
  }
  return found;
}

/** Date changes after the current link survive a failed immediate re-match. Audit keys break timestamp ties. */
async function loadDateEditedKeys(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<Set<number>> {
  const found = new Set<number>();
  for (let start = 0; start < transactionKeys.length; start += KEY_LOOKUP_CHUNK) {
    const rows = await em.getConnection().execute<{ transaction_key: number }[]>(
      `select transaction_key from transaction_audit_log
        where tenant_key = ? and transaction_key in (?) and deleted_at is null
        group by transaction_key
       having max(transaction_audit_log_key) filter (where actor_type = ? and event_type = ? and changes -> 'transactionDate' is not null)
            > coalesce(max(transaction_audit_log_key) filter (where changes -> 'transferCounterpartKey' is not null), 0)`,
      [tenantKey, transactionKeys.slice(start, start + KEY_LOOKUP_CHUNK), TransactionAuditActorType.USER, TransactionAuditEventType.USER_EDIT],
      'all', em.getTransactionContext(),
    );
    for (const row of rows) found.add(row.transaction_key);
  }
  return found;
}

function toTransferRow(entity: MatchingEntity, { audiences, inIncome, linkedAccounts, userTyped }: RowContext): TransferRow {
  const amount = entity.settlementAmount == null ? 0 : toNumber(entity.settlementAmount);
  const account = entity.accountKey;
  const portfolioKey = entity.transferDestinationPortfolioKey?.portfolioKey;
  const goalKey = entity.transferDestinationGoalKey?.goalKey;
  return {
    accountDeleted: account?.deletedAt != null,
    accountKey: account?.accountKey ?? null,
    booked: entity.transactionStatusKey?.name === 'BOOKED',
    cents: Math.round(roundMoney(amount, 2) * 100),
    counterpartKey: entity.transferCounterpartKey?.transactionKey ?? null,
    currencyKey: entity.settlementCurrencyKey?.currencyKey ?? null,
    day: entity.transactionDate ? Math.floor(new Date(entity.transactionDate).getTime() / MS_PER_DAY) : null,
    deleted: entity.deletedAt != null,
    destinationAccounts: portfolioKey != null ? (linkedAccounts.portfolios.get(portfolioKey) ?? []) : goalKey != null ? (linkedAccounts.goals.get(goalKey) ?? []) : null,
    explicitlyPaired: entity.manualTransferRole != null,
    hidden: entity.hidden,
    incomeCategory: incomeCategoryOf(inIncome.get(entity.transactionKey), entity.categorizationReason),
    privateTo: account?.isPrivate ? (audiences.get(account.accountKey) ?? '') : null,
    synced: isSyncedEntity(entity),
    transactionKey: entity.transactionKey,
    transferRate: entity.transferExchangeRate == null ? null : toNumber(entity.transferExchangeRate, 8),
    typeName: entity.transactionTypeKey?.name ?? null,
    userTyped: userTyped.has(entity.transactionKey),
  };
}
