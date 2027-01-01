import { type EntityManager, type FilterQuery, raw } from '@mikro-orm/core';
import { csv, generateInternalTransactionId } from '@wondermoney/shared';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { roundMoney } from '@utils/money';

import { bankDatedIn } from './bank-transaction-date';
import { signTransactionAmount } from './transaction-direction';
import { excludeExpired, isExpiredStatusName } from './transaction-status';

/**
 * Centralized transaction dedup.
 *
 * This service is the single place that decides "have we already ingested this
 * exact transaction on this account?" so every path can call it consistently.
 *
 * Identity is deterministic only: provider ids first, then the generated `internalTransactionId`
 * fingerprint (date+amount). Fuzzy matching (amount±tolerance, date window, merchant) is NOT done
 * here — that belongs to the pending→posted bridge and the manual "possible duplicate"
 * hint, never to silent auto-merge of two booked rows.
 */
export interface DedupCriteria {
  accountKey: Account | number;
  // Enable Banking's provider identity — kept as a separate optional field rather than unified
  // with the legacy `nordigenInternalTransactionId`, same as the underlying `Transaction` columns.
  enableBankingTransactionId?: null | string;
  externalTransactionId?: null | string;
  internalTransactionId?: null | string;
  nordigenInternalTransactionId?: null | string;
}

type FindOneCapableEm = Pick<EntityManager, 'findOne'>;

/**
 * `includeHidden`: also match rows the user hid. The bank sync needs this: a hidden row is
 * still the stored copy of that transaction, and the unique provider-id constraints cover it, so a
 * lookup that cannot see it would either fail to refresh it or store the transaction a second time.
 */
export interface DedupLookupOptions {
  /** Exclude retracted payments when looking for a duplicate warning for the user. */
  excludeExpired?: boolean;
  includeHidden?: boolean;
  /** Leave out rows whose stored amount goes the other way than this one: a refund is not the payment. */
  sameDirectionAs?: number;
}

type IdentityTerm = { enableBankingTransactionId: string } | { externalTransactionId: string } | { internalTransactionId: string } | { nordigenInternalTransactionId: string };

/**
 * Returns the existing transaction that matches any supplied identity on the same (non-deleted)
 * account, or null. Returns null without querying when no identity criteria are supplied — there
 * is nothing to dedup on, and an unscoped `$or: []` would match the whole account.
 */
export async function findExistingTransaction(em: FindOneCapableEm, criteria: DedupCriteria, options: DedupLookupOptions = {}): Promise<null | Transaction> {
  const hasProviderId = Boolean(criteria.externalTransactionId || criteria.nordigenInternalTransactionId || criteria.enableBankingTransactionId);
  const orTerms = [
    criteria.externalTransactionId ? { externalTransactionId: criteria.externalTransactionId } : undefined,
    criteria.nordigenInternalTransactionId ? { nordigenInternalTransactionId: criteria.nordigenInternalTransactionId } : undefined,
    criteria.enableBankingTransactionId ? { enableBankingTransactionId: criteria.enableBankingTransactionId } : undefined,
    // The synthetic date+amount `internalTransactionId` fingerprint is a fallback identity
    // ONLY for rows with no provider id (manual/CSV). When a bank id is present it is authoritative —
    // a fingerprint collision must never skip a row that a distinct provider id proves is a separate
    // transaction (a false-positive skip is data loss).
    !hasProviderId && criteria.internalTransactionId ? { internalTransactionId: criteria.internalTransactionId } : undefined,
  ].filter((term): term is IdentityTerm => term !== undefined);

  if (orTerms.length === 0) return null;

  const identity = { $or: orTerms, accountKey: criteria.accountKey, deletedAt: undefined } as FilterQuery<Transaction>;
  const direction = options.sameDirectionAs ? { $or: [{ settlementAmount: null }, { settlementAmount: options.sameDirectionAs < 0 ? { $lte: 0 } : { $gte: 0 } }] } : null;
  const matching = direction ? { $and: [identity, direction] } as FilterQuery<Transaction> : identity;
  const where = options.excludeExpired ? excludeExpired(matching) : matching;
  return options.includeHidden ? em.findOne(Transaction, where, { filters: { [HIDDEN_FILTER]: false } }) : em.findOne(Transaction, where);
}

/** Which identity branch of the `findExistingTransaction` $or matched, for dedup telemetry. */
export interface ExistingTransactionMatch {
  existing: Transaction;
  matchedOn: MatchedOn;
}

export type MatchedOn = 'enableBankingTransactionId' | 'externalTransactionId' | 'internalTransactionId' | 'nordigenInternalTransactionId';

/**
 * Which identity branch a matched row corresponds to, in the same priority order as the `$or`
 * (external → nordigen → enable banking → internal). `findExistingTransaction` only builds `$or`
 * terms from the supplied non-null identities, so a matched row equals the criteria on at least
 * one of them; if none of the provider ids equal the stored row, the match was the internal
 * fingerprint.
 */
export function matchedBranch(existing: Transaction, criteria: DedupCriteria): MatchedOn {
  if (criteria.externalTransactionId && existing.externalTransactionId === criteria.externalTransactionId) return 'externalTransactionId';
  if (criteria.nordigenInternalTransactionId && existing.nordigenInternalTransactionId === criteria.nordigenInternalTransactionId) return 'nordigenInternalTransactionId';
  if (criteria.enableBankingTransactionId && existing.enableBankingTransactionId === criteria.enableBankingTransactionId) return 'enableBankingTransactionId';
  return 'internalTransactionId';
}

/**
 * Same result as `findExistingTransaction` but reports which identity branch matched. Lets
 * the caller emit a `DEDUP_SKIPPED` audit row with the `matchedOn` field, so we can
 * measure the rate of false-positive skips caused by the synthetic `internalTransactionId`
 * fingerprint colliding with distinct real transactions. Use the fast `findExistingTransaction` when you don't need the matched-on
 * provenance.
 *
 * Cost: a single `$or` lookup — it delegates to `findExistingTransaction` and derives the matched
 * branch from the returned row, so it adds no extra queries on the sync hot path.
 */
export async function findExistingTransactionWithProvenance(
  em: FindOneCapableEm,
  criteria: DedupCriteria,
  options: DedupLookupOptions = {},
): Promise<ExistingTransactionMatch | null> {
  const existing = await findExistingTransaction(em, criteria, options);
  if (!existing) return null;
  return { existing, matchedOn: matchedBranch(existing, criteria) };
}

/** Feature flag gating application-level dedup detection at ingest. Live by default; set to `off` to disable. */
const TRANSACTION_DEDUP_FLAG = 'TRANSACTION_DEDUP_ENABLED';

interface ManualDedupInput {
  accountKey: Account | number;
  amount: number;
  nordigenInternalTransactionId?: null | string;
  transactionDate: Date;
  /** Gives a typed amount its sign, which the clients leave to the type. */
  transactionTypeId?: number;
}

function isDedupEnabled(): boolean {
  const value = (process.env[TRANSACTION_DEDUP_FLAG] ?? 'on').trim().toLowerCase();
  return !['0', 'false', 'no', 'off'].includes(value);
}

/**
 * Warn-and-allow duplicate detection for user-entered (manual/CSV) transactions, reporting which
 * identity branch matched. Manual entries carry no provider id, so the only identity is
 * the date+amount fingerprint — which legitimately collides (two identical coffees the same day).
 * The caller still creates the transaction and only *hints* at a possible duplicate; we never block.
 * Looks for the amount signed by its type first, the id of a file's row, then as it was sent, the
 * id of an entry typed by hand; never a row going the other way.
 * Returns null (without querying) when the dedup flag is disabled.
 */
export async function findManualDuplicate(em: FindOneCapableEm, input: ManualDedupInput): Promise<ExistingTransactionMatch | null> {
  if (!isDedupEnabled()) return null;

  const type = input.transactionTypeId === undefined ? null : await em.findOne(TransactionType, { transactionTypeKey: input.transactionTypeId });
  const signed = type ? signTransactionAmount(input.amount, type.name) : input.amount;
  for (const amount of signed === input.amount ? [signed] : [signed, input.amount]) {
    const match = await findExistingTransactionWithProvenance(em, {
      accountKey: input.accountKey,
      internalTransactionId: generateInternalTransactionId(input.transactionDate, amount),
      nordigenInternalTransactionId: input.nordigenInternalTransactionId,
    }, { excludeExpired: true, sameDirectionAs: type ? signed : undefined });
    if (match) return match;
  }
  return null;
}

/**
 * For a file import: which of `ids` (each a line's own id, an OFX FITID or a statement line's
 * fingerprint) are already on the account, and as which transaction. A file import stores a
 * line's id both as `internalTransactionId` and as the account-unique
 * `nordigenInternalTransactionId`. Hidden rows still count. Expired payments can hold a unique
 * identifier, but their fingerprints are no evidence that the payment was already imported.
 * One query per call.
 */
export async function findImportedTransactionIds(em: Pick<EntityManager, 'find'>, accountKey: number, ids: readonly string[]): Promise<Map<string, number>> {
  const unique = [...new Set(ids.filter((id) => id.length > 0))];
  if (unique.length === 0) return new Map();
  const rows = await em.find(
    Transaction,
    { $or: [excludeExpired({ internalTransactionId: { $in: unique } }), { nordigenInternalTransactionId: { $in: unique } }], accountKey, deletedAt: undefined } as FilterQuery<Transaction>,
    { fields: ['transactionKey', 'internalTransactionId', 'nordigenInternalTransactionId', 'transactionStatusKey.name'], filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['transactionStatusKey'] },
  );
  const wanted = new Set(unique);
  const found = new Map<string, number>();
  for (const row of rows) {
    const fingerprint = isExpiredStatusName(row.transactionStatusKey?.name) ? undefined : row.internalTransactionId;
    for (const id of [row.nordigenInternalTransactionId, fingerprint]) {
      if (id && wanted.has(id) && !found.has(id)) found.set(id, row.transactionKey);
    }
  }
  return found;
}

/** A transaction stored under one of the ids {@link findTransactionsSharingIds} was given. */
export interface SharedIdHolder {
  /** Its file id, or its fingerprint alone when it has no other. */
  id: string;
  transaction: Transaction;
}

/**
 * For a file import of rows whose ids other transactions may have too (`shared-import-ids.ts`):
 * every live transaction of the account under one of `ids`, or under a bank parser's own id made
 * from one of `bases` (what comes before `csv.OWN_ID_SEPARATOR`), oldest first. Hidden and
 * expired rows count as they do in {@link findImportedTransactionIds}. One query per call.
 */
export async function findTransactionsSharingIds(em: Pick<EntityManager, 'find'>, accountKey: number, { bases, ids }: { bases: readonly string[]; ids: readonly string[] }): Promise<SharedIdHolder[]> {
  if (ids.length === 0) return [];
  const madeOf = (column: string) => ({ [raw((alias) => `split_part("${alias}".${column}, '${csv.OWN_ID_SEPARATOR}', 1)`)]: { $in: [...new Set(bases)] } });
  const unique = [...new Set(ids)];
  const rows = await em.find(
    Transaction,
    {
      $or: [
        excludeExpired({ $or: [{ internalTransactionId: { $in: unique } }, madeOf('internal_transaction_id')] }),
        { nordigenInternalTransactionId: { $in: unique } },
        madeOf('nordigen_internal_transaction_id'),
      ],
      accountKey,
      deletedAt: undefined,
    } as FilterQuery<Transaction>,
    { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['transactionMerchantKey', 'transactionStatusKey'] },
  );
  const [wanted, wantedBases] = [new Set(ids), new Set(bases)];
  const isWanted = (id: null | string | undefined): id is string => {
    if (!id) return false;
    const [base] = id.split(csv.OWN_ID_SEPARATOR, 1);
    return wanted.has(id) || (base !== undefined && wantedBases.has(base));
  };
  return rows.flatMap((transaction) => {
    const fingerprint = isExpiredStatusName(transaction.transactionStatusKey?.name) ? undefined : transaction.internalTransactionId;
    const id = [transaction.nordigenInternalTransactionId, fingerprint].find(isWanted);
    return id === undefined ? [] : [{ id, transaction }];
  });
}

/** What says which statement line a transaction is; its other fields stay unread, as a file has thousands. */
const LINE_FIELDS = ['bankTransactionDate', 'descriptionDirty', 'enableBankingTransactionId', 'externalTransactionId', 'internalTransactionId', 'nordigenInternalTransactionId', 'originalAmount', 'originalCurrencyKey', 'settlementAmount', 'settlementCurrencyKey', 'transactionDate', 'transactionStatusKey.name', 'uneditedSettlementAmount'] as const;

/**
 * For a statement import (`statement-line-ids.ts`): every live transaction of the account under one
 * of `ids`, oldest first. Hidden and expired rows count as they do in
 * {@link findImportedTransactionIds}. One query per call.
 */
export async function findTransactionsUnderLineIds(em: Pick<EntityManager, 'find'>, accountKey: number, ids: readonly string[]): Promise<SharedIdHolder[]> {
  const wanted = new Set(ids);
  const rows = await em.find(
    Transaction,
    { $or: [excludeExpired({ internalTransactionId: { $in: [...wanted] } }), { nordigenInternalTransactionId: { $in: [...wanted] } }], accountKey, deletedAt: undefined } as FilterQuery<Transaction>,
    { fields: LINE_FIELDS, filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['transactionStatusKey'] },
  ) as unknown as Transaction[];
  return rows.flatMap((transaction) => {
    const fingerprint = isExpiredStatusName(transaction.transactionStatusKey?.name) ? undefined : transaction.internalTransactionId;
    const id = [transaction.nordigenInternalTransactionId, fingerprint].find((candidate) => candidate && wanted.has(candidate));
    return id ? [{ id, transaction }] : [];
  });
}

/** Amounts a query names; past them it reads every line of the days. */
const MOST_AMOUNTS = 1000;

/**
 * For a statement import: the live transactions of the account dated from `from` to before `to`
 * that a statement import stored under a short reference (`ref:12`), oldest first, those with one
 * of `amounts` at least. One query per call.
 */
export async function findStatementLines(em: Pick<EntityManager, 'find'>, accountKey: number, { amounts, from, to }: { amounts: readonly number[]; from: Date; to: Date }): Promise<SharedIdHolder[]> {
  const cents = [...new Set(amounts.map((amount) => roundMoney(amount, 2)))];
  const amountIn = (sql: (alias: string) => string) => ({ [raw((alias) => `round((${sql(alias)})::numeric, 2)`)]: { $in: cents } });
  const rows = await em.find(
    Transaction,
    excludeExpired({
      accountKey,
      deletedAt: undefined,
      nordigenInternalTransactionId: { $re: '^ref:.{1,20}$' },
      ...bankDatedIn({ $gte: from, $lt: to }),
      ...(cents.length <= MOST_AMOUNTS ? { $or: [amountIn((alias) => `coalesce("${alias}".unedited_settlement_amount, "${alias}".settlement_amount)`), amountIn((alias) => `"${alias}".original_amount`)] } : {}),
    } as FilterQuery<Transaction>),
    { fields: LINE_FIELDS, filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['transactionStatusKey'] },
  ) as unknown as Transaction[];
  return rows.map((transaction) => {
    const id = transaction.nordigenInternalTransactionId;
    if (!id) throw new Error('Missing transaction reference');
    return { id, transaction };
  });
}

/**
 * For a file import: which of `ids` a deleted transaction of the account still holds as its unique
 * `nordigenInternalTransactionId`. Deleted rows are no duplicates, so such a line may be imported
 * again, once {@link releaseDeletedTransactionId} has freed the id. One query per call.
 */
export async function findDeletedTransactionIds(em: Pick<EntityManager, 'find'>, accountKey: number, ids: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter((id) => id.length > 0))];
  if (unique.length === 0) return new Set();
  const rows = await em.find(Transaction, deletedHolder(accountKey, { $in: unique }), { fields: ['nordigenInternalTransactionId'], filters: { [HIDDEN_FILTER]: false } });
  return new Set(rows.flatMap((row) => (row.nordigenInternalTransactionId ? [row.nordigenInternalTransactionId] : [])));
}

/**
 * Take a unique id from the deleted transaction holding it, for the live row about to be stored
 * under it. The live row needs the id: transfer matching pairs only rows that carry one, and the
 * unique index keeps two imports from storing the same line. A native update, because it must
 * reach the database before that row's insert.
 */
export async function releaseDeletedTransactionId(em: Pick<EntityManager, 'nativeUpdate'>, accountKey: number, id: string): Promise<void> {
  await em.nativeUpdate(Transaction, deletedHolder(accountKey, id), { nordigenInternalTransactionId: null }, { filters: { [HIDDEN_FILTER]: false } });
}

function deletedHolder(accountKey: number, id: string | { $in: string[] }): FilterQuery<Transaction> {
  return { accountKey, deletedAt: { $ne: null }, nordigenInternalTransactionId: id } as FilterQuery<Transaction>;
}

/** Boolean convenience over {@link findManualDuplicate} for callers that only need the hint. */
export async function isPossibleManualDuplicate(em: FindOneCapableEm, input: ManualDedupInput): Promise<boolean> {
  return (await findManualDuplicate(em, input)) !== null;
}
