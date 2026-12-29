import type { EntityManager } from '@mikro-orm/postgresql';

import { HouseholdRole } from '@entity/AppuserTenant';
import { Transaction } from '@entity/Transaction';
import { type AccountActor, assertTransactionWritable } from '@service/account/account-access';
import { writableAccountSql } from '@service/account/account-visibility-sql';
import { LIKELY_DUPLICATE_WINDOW_DAYS, type LikelyDuplicateCandidate, type LikelyDuplicateRow, matchLikelyDuplicates } from '@service/transaction-import/likely-duplicate-match';

import { bankSyncedTransactionSql } from './transaction-deletion.service';
import { EXPIRED_TRANSACTION_STATUS, isPendingStatusName } from './transaction-status';

/**
 * Which transactions entered by hand look like one the bank sent, so a person can say whether they
 * are the same payment (`transaction-match.service.ts`).
 *
 * Worked out each time it is read, from the rows as they are: a suggestion goes away by itself once
 * either row is edited, deleted, hidden or matched, and entries made before the feature have one too.
 * Only the answer "keep both" is stored (`TransactionMatchDismissal`).
 *
 * An entry is a live, visible row on a bank-connected account with no id or text of a bank or a file
 * (as `canEditTransactionDate` has it) that no statement import stored: typed, or read from a
 * receipt. The bank's side is a live, visible row it sent, pending or posted. Which two go together
 * is the import's rule (`matchLikelyDuplicates`): one account and currency, the same signed amount to
 * the cent, at most {@link LIKELY_DUPLICATE_WINDOW_DAYS} days apart, each row in one suggestion at
 * most. Where the import leaves a row undecided between several, the closest one is suggested here:
 * the person sees both and decides.
 */

/** How far from the entry the bank's transactions offered for a match by hand may be. */
const CANDIDATE_WINDOW_DAYS = 30;

/** The transaction the bank sent, as the list shows it beside the entry. */
export interface MatchSuggestionDto {
  /** The bank's own date while `transactionDate` is one a person chose: what a match measures a typed date from. */
  bankTransactionDate: Date | null;
  description: null | string;
  merchantName: null | string;
  pending: boolean;
  settlementAmount: null | number;
  settlementCurrencyKey: null | { code: string };
  transactionDate: Date | null;
  transactionKey: number;
}

export interface MatchSuggestionViewer {
  /** The member's household role: a viewer can match nothing, so nothing is suggested to them. */
  householdRole: HouseholdRole | undefined;
  tenantKey: number;
  viewerAppuserKey: number;
}

interface PairRow {
  bank_amounts: string[];
  bank_day: string;
  bank_key: number;
  bank_name: null | string;
  currency: string;
  dismissed: boolean;
  entered_amount: string;
  entered_day: string;
  entered_key: number;
  entered_name: null | string;
}

/** The suggestions on the accounts the viewer may change (only `accountKeys`, when given): each entry's key to the bank row's. */
export async function findMatchSuggestions(em: EntityManager, viewer: MatchSuggestionViewer, accountKeys?: readonly number[]): Promise<Map<number, number>> {
  if (viewer.householdRole === HouseholdRole.VIEWER) return new Map();
  const onAccounts = accountKeys && accountKeys.length > 0 ? 'and account.account_key in (?)' : '';
  const day = (alias: string) => `(${alias}.transaction_date at time zone 'UTC')::date`;
  const name = (alias: string) => `coalesce((select merchant.name from transaction_merchant merchant where merchant.transaction_merchant_key = ${alias}.transaction_merchant_key), ${alias}.description, ${alias}.description_dirty)`;
  // Every pair the rule may take, dismissed ones included: they are left out one by one below.
  const pairs = await em.getConnection().execute<PairRow[]>(
    `select entered.transaction_key as entered_key, ${day('entered')}::text as entered_day, entered.settlement_amount::text as entered_amount, ${name('entered')} as entered_name,
        bank.transaction_key as bank_key, ${day('bank')}::text as bank_day, ${name('bank')} as bank_name,
        array_remove(array[bank.settlement_amount::text, bank.unedited_settlement_amount::text], null) as bank_amounts, currency.code as currency,
        exists (select 1 from transaction_match_dismissal kept where kept.entered_transaction_key = entered.transaction_key and kept.bank_transaction_key = bank.transaction_key and kept.deleted_at is null) as dismissed
      from "transaction" entered
      join account on account.account_key = entered.account_key
      join currency on currency.currency_key = entered.settlement_currency_key
      join "transaction" bank on bank.account_key = entered.account_key and bank.tenant_key = entered.tenant_key and bank.settlement_currency_key = entered.settlement_currency_key
        and bank.transaction_date >= entered.transaction_date - make_interval(days => ${LIKELY_DUPLICATE_WINDOW_DAYS + 1})
        and bank.transaction_date <= entered.transaction_date + make_interval(days => ${LIKELY_DUPLICATE_WINDOW_DAYS + 1})
        and (round(bank.settlement_amount, 2) = round(entered.settlement_amount, 2) or round(bank.unedited_settlement_amount, 2) = round(entered.settlement_amount, 2))
      where entered.tenant_key = ? and account.tenant_key = ? and account.deleted_at is null ${onAccounts}
        and (account.bank_connection_key is not null or account.enable_banking_connection_key is not null or account.nordigen_requisition_key is not null)
        and ${writableAccountSql('account', viewer.viewerAppuserKey)}
        and entered.enable_banking_transaction_id is null and entered.nordigen_internal_transaction_id is null and entered.external_transaction_id is null and entered.description_dirty is null
        and entered.settlement_amount <> 0 and ${liveSql('entered')}
        and not exists (select 1 from transaction_import_row imported where imported.imported_transaction_key = entered.transaction_key)
        and ${bankSyncedTransactionSql('bank', 'account')} and ${liveSql('bank')}`,
    [viewer.tenantKey, viewer.tenantKey, ...(onAccounts ? [[...(accountKeys ?? [])]] : [])],
    'all',
    em.getTransactionContext(),
  );
  return choosePairs(pairs);
}

function choosePairs(pairs: readonly PairRow[]): Map<number, number> {
  const rows = new Map<number, LikelyDuplicateRow>();
  const candidates = new Map<number, LikelyDuplicateCandidate>();
  const dismissed = new Set<string>();
  const pairOf = (entered: number, bank: number) => `${entered}:${bank}`;
  for (const pair of pairs) {
    rows.set(pair.entered_key, { amount: Number(pair.entered_amount), currency: pair.currency, date: pair.entered_day, name: pair.entered_name, sourceRow: pair.entered_key });
    candidates.set(pair.bank_key, { amounts: pair.bank_amounts.map(Number), currency: pair.currency, date: new Date(pair.bank_day), name: pair.bank_name, transactionKey: pair.bank_key });
    if (pair.dismissed) dismissed.add(pairOf(pair.entered_key, pair.bank_key));
  }
  // Two accounts' rows never meet: a pair is only ever read on one account.
  const together = new Set(pairs.map((pair) => pairOf(pair.entered_key, pair.bank_key)));
  const outcomes = matchLikelyDuplicates([...rows.values()], [...candidates.values()], { excluded: (entered, bank) => !together.has(pairOf(entered, bank)) || dismissed.has(pairOf(entered, bank)) });

  const chosen = new Map<number, number>();
  for (const [entered, outcome] of outcomes) if (outcome.status === 'match') chosen.set(entered, outcome.transactionKey);
  const taken = new Set(chosen.values());
  for (const [entered, outcome] of [...outcomes].sort(([a], [b]) => a - b)) {
    if (outcome.status !== 'ambiguous') continue;
    // Closest first, as the matcher orders them.
    const free = outcome.candidates.find((bank) => !taken.has(bank));
    if (free === undefined) continue;
    chosen.set(entered, free);
    taken.add(free);
  }
  return chosen;
}

/** The bank's row of each suggestion, for the entries among `transactionKeys`. */
export async function describeMatchSuggestions(em: EntityManager, tenantKey: number, suggestions: ReadonlyMap<number, number>, transactionKeys: readonly number[]): Promise<Map<number, MatchSuggestionDto>> {
  const shown = transactionKeys.flatMap((entered) => { const bank = suggestions.get(entered); return bank === undefined ? [] : [{ bank, entered }]; });
  if (shown.length === 0) return new Map();
  const rows = await em.find(Transaction, { tenantKey: { tenantKey }, transactionKey: { $in: shown.map(({ bank }) => bank) } }, { populate: ['settlementCurrencyKey', 'transactionMerchantKey', 'transactionStatusKey'] });
  const byKey = new Map(rows.map((row) => [row.transactionKey, row]));
  return new Map(shown.flatMap(({ bank, entered }) => {
    const row = byKey.get(bank);
    return row ? [[entered, describeBankRow(row)]] : [];
  }));
}

/**
 * The bank's transactions a person may match this entry with by hand: those of its account, currency
 * and direction, whatever their amount. The same amount comes first, then the closest date. Without a
 * `search` (in the description or the merchant's name) they are at most {@link CANDIDATE_WINDOW_DAYS}
 * days away.
 */
export async function listMatchCandidates(em: EntityManager, actor: AccountActor, enteredKey: number, options: { limit: number; search?: string }): Promise<MatchSuggestionDto[]> {
  await assertTransactionWritable(em, enteredKey, actor);
  const search = options.search?.trim();
  const pattern = `%${(search ?? '').replace(/[\\%_]/gu, (match) => `\\${match}`)}%`;
  const apart = 'abs(extract(epoch from bank.transaction_date - entered.transaction_date))';
  const found = await em.getConnection().execute<{ bank_key: number }[]>(
    `select bank.transaction_key as bank_key
      from "transaction" entered
      join account on account.account_key = entered.account_key
      join "transaction" bank on bank.account_key = entered.account_key and bank.tenant_key = entered.tenant_key and bank.settlement_currency_key = entered.settlement_currency_key
        and sign(bank.settlement_amount) = sign(entered.settlement_amount)
      left join transaction_merchant merchant on merchant.transaction_merchant_key = bank.transaction_merchant_key
      where entered.transaction_key = ? and entered.tenant_key = ? and entered.deleted_at is null and not ${bankSyncedTransactionSql('entered', 'account')}
        and ${bankSyncedTransactionSql('bank', 'account')} and ${liveSql('bank')}
        and ${search ? '(bank.description ilike ? or bank.description_dirty ilike ? or merchant.name ilike ?)' : `${apart} <= ${CANDIDATE_WINDOW_DAYS * 86_400}`}
      order by round(bank.settlement_amount, 2) <> round(entered.settlement_amount, 2), ${apart}, bank.transaction_key desc
      limit ?`,
    [enteredKey, actor.tenantKey, ...(search ? [pattern, pattern, pattern] : []), options.limit],
    'all',
    em.getTransactionContext(),
  );
  const rows = await em.find(Transaction, { tenantKey: { tenantKey: actor.tenantKey }, transactionKey: { $in: found.map((row) => row.bank_key) } }, { populate: ['settlementCurrencyKey', 'transactionMerchantKey', 'transactionStatusKey'] });
  const byKey = new Map(rows.map((row) => [row.transactionKey, row]));
  return found.flatMap(({ bank_key }) => { const row = byKey.get(bank_key); return row ? [describeBankRow(row)] : []; });
}

function describeBankRow(row: Transaction): MatchSuggestionDto {
  return {
    bankTransactionDate: row.bankTransactionDate ?? null,
    description: row.description ?? null,
    merchantName: row.transactionMerchantKey?.name ?? null,
    pending: isPendingStatusName(row.transactionStatusKey?.name),
    settlementAmount: row.settlementAmount ?? null,
    settlementCurrencyKey: row.settlementCurrencyKey ? { code: row.settlementCurrencyKey.code } : null,
    transactionDate: row.transactionDate ?? null,
    transactionKey: row.transactionKey,
  };
}

/** A row that is still there, visible, and not cancelled by the bank. */
function liveSql(alias: string): string {
  return `${alias}.deleted_at is null and not ${alias}.hidden and not exists (
        select 1 from transaction_status status where status.transaction_status_key = ${alias}.transaction_status_key and status.name = '${EXPIRED_TRANSACTION_STATUS}')`;
}
