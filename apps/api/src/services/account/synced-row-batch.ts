import { type EntityClass, type EntityData, type EntityManager, helper, type Primary, Utils } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Currency } from '@entity/Currency';
import { ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { loadRateTable, rateScope, type ResolvedRate, type ResolvingRateTable } from '@service/currency/exchange-rate';
import { writeBankTransaction } from '@service/loan/loan-balance-guard';
import { endRowsOnAccountBalance, isBankLinkedAccount } from '@service/transaction/balance-chain.service';
import { createHouseholdMerchants, findHouseholdMerchants, merchantNamesOf } from '@service/transaction/household-merchant';
import { followPayment, type PaymentAmount, paymentAmountOf } from '@service/transaction/paired-entry.service';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { type DedupCriteria, type ExistingTransactionMatch, matchedBranch } from '@service/transaction/transaction-dedup.service';
import { lockTransactionRows, withAccountsLocked } from '@service/transaction/transaction-lock';
import { splitAmong } from '@service/transaction/transaction-split.service';
import { safeErrorReason } from '@utils/database-error';
import logger from '@utils/logger';
import { moneyEquals } from '@utils/money';

/** How many rows of a bank's answer the sync looks up and stores at a time. */
export const SYNC_BATCH_ROWS = 100;

/** The column a provider's rows are identified by. */
type IdColumn = 'enableBankingTransactionId' | 'nordigenInternalTransactionId';

/** What the batch is about, known before its first row is stored. */
export interface SyncedRowBatchInput {
  account: Account;
  /** The currencies and days its rows may be converted at. */
  conversions: { codes: readonly string[]; dates: readonly Date[]; to: string };
  /** Every `transaction_id` its rows may be stored under (`externalTransactionId`), where that finds a row. */
  externalIds: readonly string[];
  idColumn: IdColumn;
  /** Every id its rows may be stored under. */
  ids: readonly string[];
  tenantKey: number;
}

/** What a row becomes, decided on the row as stored. */
export interface RowDecision {
  changes: EntityData<Transaction>;
  /** Whether the change may move a loan the row repays, which must then be locked first (`writeBankTransaction`). */
  guarded?: boolean;
  /** The bank's name for it, resolved to the household's merchant; none leaves the merchant as it is. */
  merchantName?: string;
}

/** A row to be stored. */
export interface SyncedRow<Outcome> {
  /**
   * What to write, given the row as stored now, locked and read in `tx`; null leaves it alone. A person
   * can have edited it since it was looked up, so nothing decided before that is written.
   */
  decide: (tx: EntityManager, stored: null | Transaction) => Promise<null | RowDecision>;
  /** The stored row it updates, as looked up; none for a new one. */
  existing?: Transaction;
  /** Every id it is, or will be, stored under. */
  ids: readonly (string | undefined)[];
  /** What a write the database refused comes to. */
  refused: (error: unknown) => Outcome;
  /** What storing it came to; null when it was left alone. `reviewed`: the loan repayments that now need review. */
  stored: (transaction: null | Transaction, reviewed: number[]) => Outcome;
}

/** Thrown inside a write to end it: these names have no merchant yet, and one is created outside it. */
class MerchantsMissing extends Error {
  constructor(readonly names: string[]) { super('The household has no merchant of these names'); }
}

/** A row whose write must lock the loans it repays, or the entry that follows its amount, first, so it can't be written with the others. */
class LinksNotLocked extends Error {}

/** How often a write starts over because a merchant it names was deleted since it was created. */
const MAX_STARTS = 5;

/** Stored rows by an id several may share, each under the id it has now. */
class RowsById {
  private readonly idOf = new Map<number, string>();
  private readonly rows = new Map<string, Map<number, Transaction>>();

  /** The first row under this id that `takes` accepts. */
  find(id: string, takes: (stored: Transaction) => boolean): null | Transaction {
    for (const stored of this.rows.get(id)?.values() ?? []) if (takes(stored)) return stored;
    return null;
  }

  /** Puts the row under `id`, in the place of what was known of it. */
  set(stored: Transaction, id: null | string | undefined): void {
    const key = stored.transactionKey;
    const before = this.idOf.get(key);
    if (before !== undefined && before !== id) {
      this.rows.get(before)?.delete(key);
      this.idOf.delete(key);
    }
    if (!id) return;
    this.idOf.set(key, id);
    const under = this.rows.get(id);
    if (under) under.set(key, stored); else this.rows.set(id, new Map([[key, stored]]));
  }
}

/**
 * Some rows of one account's bank answer, read and written together: what a row is looked up in is
 * read once for all of them, and the rows with nothing special about them (a new row, or a stored one
 * that keeps its ids and moves no loan or added entry) are written in one database transaction. One the database refuses
 * stores none of them, and each is then stored on its own, so a refused row is the only one missing.
 *
 * Every write locks the account and the rows first (`transaction-lock.ts`), reads them again and only
 * then decides what to write, on an entity manager of its own that is dropped after it. So an edit made
 * since the lookup is kept, and a refused write leaves nothing behind.
 *
 * Rows are still decided one by one, in the bank's order. A row that may be the same transaction as one
 * still waiting (`holds`) must have the waiting rows stored first, so that it finds it.
 */
export class SyncedRowBatch<Outcome> {
  private readonly audits: Parameters<typeof TransactionAuditService.log>[1][] = [];
  private readonly heldIds = new Set<string>();
  private rates: Promise<ResolvingRateTable> | undefined;
  private readonly storedByExternalId = new RowsById();
  private readonly storedById = new RowsById();
  private readonly updated: Transaction[] = [];
  private waiting: SyncedRow<Outcome>[] = [];

  private constructor(private readonly em: EntityManager, private readonly input: SyncedRowBatchInput) {}

  static async open<Outcome>(em: EntityManager, input: SyncedRowBatchInput): Promise<SyncedRowBatch<Outcome>> {
    const batch = new SyncedRowBatch<Outcome>(em, input);
    const { account, externalIds, idColumn, ids } = input;
    // Hidden and deleted rows too: each lookup says which it takes, the oldest first.
    const stored = ids.length === 0 ? [] : await em.find(Transaction, {
      ...(externalIds.length > 0 ? { $or: [{ [idColumn]: { $in: [...ids] } }, { externalTransactionId: { $in: [...externalIds] } }] } : { [idColumn]: { $in: [...ids] } }),
      accountKey: account,
    }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' } });
    for (const row of stored) batch.note(row);
    return batch;
  }

  /** An audit entry, written after the waiting rows. */
  audit(entry: Parameters<typeof TransactionAuditService.log>[1]): void { this.audits.push(entry); }

  /** The stored row under this id, a deleted one only `withDeleted`. */
  find(id: string, { withDeleted = false } = {}): null | Transaction {
    return this.storedById.find(id, (stored) => withDeleted || !stored.deletedAt);
  }

  /** `findExistingTransactionWithProvenance`, for a provider whose rows are also found by their `transaction_id`. */
  findMatch(criteria: DedupCriteria): ExistingTransactionMatch | null {
    const own = criteria.nordigenInternalTransactionId ? this.find(criteria.nordigenInternalTransactionId) : null;
    const existing = own ?? (criteria.externalTransactionId ? this.storedByExternalId.find(criteria.externalTransactionId, (stored) => !stored.deletedAt) : null);
    return existing ? { existing, matchedOn: matchedBranch(existing, criteria) } : null;
  }

  /** Whether a waiting row is, or will be, stored under one of these ids. */
  holds(ids: readonly string[]): boolean { return ids.some((id) => this.heldIds.has(id)); }

  /**
   * A row as it is stored now, for the rows after it to find. Each write has an entity manager of its
   * own, so this is another object than the one read before: it takes that one's place, under its ids of
   * now only.
   */
  note(stored: Transaction): void {
    this.storedById.set(stored, stored[this.input.idColumn]);
    this.storedByExternalId.set(stored, stored.externalTransactionId);
  }

  /** The rate `resolveExchangeRate` picks, from the batch's own table. */
  async rateOn(from: Currency, to: Currency, date: Date): Promise<null | ResolvedRate> {
    const { codes, dates, to: ownCode } = this.input.conversions;
    const times = dates.map((day) => day.getTime());
    this.rates ??= loadRateTable(this.em, codes.map((code) => ({ from: code, to: ownCode })), { from: new Date(Math.min(...times)), to: new Date(Math.max(...times)) }, rateScope(this.input.tenantKey));
    return (await this.rates).resolve(from.code, to.code, date);
  }

  /** Leaves a row to be stored with the others. */
  wait(row: SyncedRow<Outcome>): void {
    this.waiting.push(row);
    for (const id of [...row.ids, row.existing?.[this.input.idColumn], row.existing?.externalTransactionId]) if (id) this.heldIds.add(id);
  }

  /**
   * Stores the waiting rows, then the audit entries, and calls `onSplit` for each updated row that is
   * split. A merchant that cannot be stored fails the call, as it fails the account, once the rows
   * before it are stored.
   */
  async store(onOutcome: (outcome: Outcome) => void, onSplit: (stored: Transaction) => Promise<void>): Promise<void> {
    const waiting = this.waiting;
    this.waiting = [];
    this.heldIds.clear();
    try {
      const apart = waiting.length > 1 ? await this.storeTogether(waiting, onOutcome) : waiting;
      for (const row of apart) onOutcome(await this.storeAlone(row));
    } finally {
      await TransactionAuditService.logAll(this.em, this.audits.splice(0));
      const updated = this.updated.splice(0);
      // Best-effort, as `onSplit` is: the rows are stored either way.
      const split = await splitAmong(this.em, updated).catch((error: unknown) => {
        logger.warn({ reason: safeErrorReason(error) }, 'Reading which synced transactions are split failed');
        return new Set<number>();
      });
      for (const stored of updated) if (split.has(stored.transactionKey)) await onSplit(stored);
    }
  }

  /** Stores one row in a transaction of its own, which locks the loans it repays and the entry added for it when it may move one. */
  async storeAlone(row: SyncedRow<Outcome>): Promise<Outcome> {
    let written: null | Transaction = null;
    let reviewed: number[] = [];
    const { existing } = row;
    const alone = (linksLocked: boolean) => async (tx: EntityManager) => { [written = null] = (await this.write(tx, [row], linksLocked)).stored; };
    try {
      await this.withMerchants(async () => {
        try {
          await this.transact(alone(false));
        } catch (error) {
          if (!(error instanceof LinksNotLocked) || !existing) throw error;
          reviewed = await writeBankTransaction(this.ownEm(), this.input.tenantKey, existing.transactionKey, alone(true));
        }
      });
    } catch (error) {
      if (error instanceof MerchantNotStored) throw error.cause;
      return row.refused(error);
    }
    return this.done(row, written, reviewed);
  }

  private done(row: SyncedRow<Outcome>, written: null | Transaction, reviewed: number[] = []): Outcome {
    if (written) {
      this.note(written);
      if (row.existing) this.updated.push(written);
    }
    return row.stored(written, reviewed);
  }

  private ownEm(): EntityManager { return this.em.fork({ keepTransactionContext: true }); }

  /** Stores the rows in one transaction, and returns those still to be stored on their own: every one when the database refused any. */
  private async storeTogether(rows: SyncedRow<Outcome>[], onOutcome: (outcome: Outcome) => void): Promise<SyncedRow<Outcome>[]> {
    let written: Awaited<ReturnType<typeof this.write>> | undefined;
    try {
      await this.withMerchants(() => this.transact(async (tx) => { written = await this.write(tx, rows, false, true); }));
    } catch { return rows; }
    const apart = new Set(written?.apart);
    for (const [index, row] of rows.entries()) if (!apart.has(row)) onOutcome(this.done(row, written?.stored[index] ?? null));
    return [...apart];
  }

  /** Runs `write` in a transaction that holds the account. */
  private transact(write: (tx: EntityManager) => Promise<void>): Promise<void> {
    return withAccountsLocked(this.ownEm(), this.input.tenantKey, [this.input.account.accountKey], write);
  }

  /** Runs `attempt`, again once the merchants it misses are created: outside it, so no transaction holds a new merchant others wait for. */
  private async withMerchants(attempt: () => Promise<void>): Promise<void> {
    for (let starts = 1; ; starts += 1) {
      try {
        await attempt();
        return;
      } catch (error) {
        if (!(error instanceof MerchantsMissing) || starts === MAX_STARTS) throw error;
        try {
          await createHouseholdMerchants(this.em, this.input.tenantKey, error.names);
        } catch (cause) { throw new MerchantNotStored('A merchant of a synced row was not stored', { cause }); }
      }
    }
  }

  /**
   * Locks and reads the rows, decides each on what is stored now, and flushes. The rows written, in the
   * order given; those `apart` need their loans, or the entry added for them, locked first.
   */
  private async write(tx: EntityManager, rows: readonly SyncedRow<Outcome>[], linksLocked: boolean, setApart = false): Promise<{ apart: SyncedRow<Outcome>[]; stored: (null | Transaction)[] }> {
    const { tenantKey } = this.input;
    const keys = rows.flatMap((row) => row.existing?.transactionKey ?? []);
    await lockTransactionRows(tx, tenantKey, keys);
    const current = keys.length === 0 ? [] : await tx.find(Transaction, { accountKey: this.input.account, transactionKey: { $in: keys } }, { filters: false, refresh: true });
    // A row's merchant may be one deleted or merged away since.
    const merchantKeys = [...new Set(current.flatMap((row) => row.transactionMerchantKey?.transactionMerchantKey ?? []))];
    if (merchantKeys.length > 0) await tx.find(TransactionMerchant, { transactionMerchantKey: { $in: merchantKeys } }, { filters: false });
    const byKey = new Map(current.map((row) => [row.transactionKey, row]));

    const decided: { decision: null | RowDecision; row: null | Transaction }[] = [];
    const apart: SyncedRow<Outcome>[] = [];
    for (const row of rows) {
      const stored = row.existing ? byKey.get(row.existing.transactionKey) ?? null : null;
      const decision = await row.decide(tx, stored);
      const guarded = !linksLocked && decision !== null && (decision.guarded === true || movesAddedEntry(stored, decision.changes));
      if (guarded) {
        if (!setApart) throw new LinksNotLocked();
        apart.push(row);
      }
      decided.push({ decision: guarded ? null : decision, row: stored });
    }

    const names = decided.flatMap(({ decision }) => decision?.merchantName ?? []);
    const merchants = await findHouseholdMerchants(tx, tenantKey, names);
    const missing = names.filter((name) => { const { normalizedName } = merchantNamesOf(name); return normalizedName && !merchants.has(normalizedName); });
    if (missing.length > 0) throw new MerchantsMissing(missing);

    const paid: { before: PaymentAmount; payment: Transaction }[] = [];
    const stored = decided.map(({ decision, row }) => {
      if (!decision) return null;
      if (row && movesAddedEntry(row, decision.changes)) paid.push({ before: paymentAmountOf(row), payment: row });
      const { changes, merchantName } = decision;
      // A name with nothing left once normalized names no merchant (`findOrCreateHouseholdMerchant`).
      const values = ownReferences(tx, merchantName === undefined ? changes : { ...changes, transactionMerchantKey: merchants.get(merchantNamesOf(merchantName).normalizedName) });
      const entity = row ? Object.assign(row, values) : tx.create(Transaction, values, { partial: true });
      tx.persist(entity);
      return entity;
    });
    await tx.flush();
    for (const { before, payment } of paid) await followPayment(tx, payment, before);
    if (stored.some(Boolean)) await endUnlinkedBankRows(tx, tenantKey, this.input.account.accountKey);
    return { apart, stored };
  }
}

/**
 * A sync can outlive the account's bank link. Read again under the account lock, after the rows
 * are flushed. A disconnected account must open on the new history before another writer can
 * see it, even when the sync has no final rebuild. A new connection owns its own balances.
 */
export async function endUnlinkedBankRows(tx: EntityManager, tenantKey: number, accountKey: number): Promise<void> {
  const account = await tx.findOne(Account, { accountKey, deletedAt: null, tenantKey: { tenantKey } }, { filters: false, refresh: true });
  if (account && !isBankLinkedAccount(account)) await endRowsOnAccountBalance(tx, account, { $ne: null });
}

/** Whether the change moves the amount of a transfer a person linked, whose other side may be an entry that follows it (`paired-entry.service.ts`). */
function movesAddedEntry(stored: null | Transaction, { settlementAmount }: EntityData<Transaction>): boolean {
  return stored?.manualTransferRole === ManualTransferRole.OUTGOING && typeof settlementAmount === 'number' && !moneyEquals(settlementAmount, stored.settlementAmount ?? 0);
}

/** The household's merchant could not be created: fails the account, not the row. */
class MerchantNotStored extends Error {}

/** `changes` with each entity it names as this entity manager's own reference, which it neither reads nor writes. */
function ownReferences(em: EntityManager, changes: EntityData<Transaction>): EntityData<Transaction> {
  return Object.fromEntries(Object.entries(changes).map(([field, value]) => [field, Utils.isEntity<object>(value) ? em.getReference<object>(value.constructor as EntityClass<object>, helper(value).getPrimaryKey() as Primary<object>) : value]));
}
