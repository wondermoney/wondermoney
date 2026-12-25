import type { EntityManager } from '@mikro-orm/postgresql';
import { csv, type transactionImport } from '@wondermoney/shared';

import type { Transaction } from '@entity/Transaction';
import { findStatementLines, findTransactionsUnderLineIds, type SharedIdHolder } from '@service/transaction/transaction-dedup.service';
import { roundMoney } from '@utils/money';
import { isSmallNumber } from '@utils/small-number';

import { importedText, statedAmounts } from './imported-transaction';
import type { SharedIdOutcome, SharedIdRow } from './shared-import-ids';

/**
 * Which stored transaction each line of a statement is, when the file gives no id that is surely the
 * bank's: none at all, or a small plain number (`isSmallNumber`). Such a number may be the bank's
 * own, or may count the rows of this one file and start again in the next. So a line is known both by
 * its number and by what it says (day, amount, description), however the transaction was stored:
 *
 *   1. its number and what it says, or what it says alone under an id made of it: a `duplicate`.
 *   2. when the numbers were given again (`renumbered`: one is stored for a transaction that has
 *      neither the line's amount nor its day and description), or the line has none, what it
 *      says, under whatever small number it was stored: a `duplicate`. Otherwise that is a
 *      `possible_duplicate`: a bank's own numbers also tell two equal payments apart, so an import in
 *      one step takes the line in when no transaction has its number.
 *   3. its number and its amount, or its day and description: the bank or the person may have changed the rest,
 *      or a monthly payment may have the same place in the next file. A `possible_duplicate`.
 *      When the numbers were given again and none agrees, only the same number, day and amount.
 *
 * Each transaction answers for one line, so equal lines are counted. A line left takes its number as
 * its id while that is free, else the id made of what it says.
 *
 * The commit settles the lines it writes again (`recheck`), with those that say the same. It keeps
 * what the review matched and whether the numbers were given again, and matches only 1 and 2.
 */

type Line = SharedIdRow & { identity: transactionImport.SharedImportIdentity };

/** Ids per query, well under the parameters Postgres takes. */
const LOOKUP_BATCH = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function settleStatementLines(em: Pick<EntityManager, 'find'>, accountKey: number, lines: readonly Line[], { recheck = false } = {}): Promise<Map<number, SharedIdOutcome>> {
  const outcomes = new Map<number, SharedIdOutcome>();
  if (lines.length === 0) return outcomes;
  const byId = new Map<string, SharedIdHolder[]>();
  const taken = new Set<null | string | undefined>();
  const ids = [...new Set(lines.flatMap(({ identity }) => [identity.ownId, ...(identity.numberId ? [identity.numberId] : [])]))];
  for (let start = 0; start < ids.length; start += LOOKUP_BATCH) {
    for (const holder of await findTransactionsUnderLineIds(em, accountKey, ids.slice(start, start + LOOKUP_BATCH))) {
      append(byId, holder.id, holder);
      taken.add(holder.transaction.internalTransactionId).add(holder.transaction.nordigenInternalTransactionId);
    }
  }

  const answered = new Set(lines.flatMap(({ importedAs }) => importedAs ?? []));
  const isOpen = ({ transaction }: SharedIdHolder) => !answered.has(transaction.transactionKey);
  const left = new Set(lines.filter(({ importedAs }) => importedAs === undefined));
  const pair = (line: Line, holder: SharedIdHolder, status: 'duplicate' | 'possible_duplicate') => {
    outcomes.set(line.key, { externalId: holder.id, matched: holder.transaction.transactionKey, status });
    answered.add(holder.transaction.transactionKey);
    left.delete(line);
  };
  const says = new Map(lines.map((line) => [line, lineText(line.normalized.date, line.normalized.amount, csv.bankRowText(line.normalized.description))]));
  const saysSame = (line: Line, { transaction }: SharedIdHolder) => transactionTexts(transaction).includes(says.get(line)!);
  const underNumber = ({ identity }: Line) => (identity.numberId === undefined ? [] : byId.get(identity.numberId) ?? []);

  // What the review matched answers for no other line, whichever of the ids it is under.
  const reviewed = new Map([...left].flatMap((line) => (line.reviewed ? [[line.reviewed.matched, line] as const] : [])));
  for (const holder of [...byId.values()].flat()) {
    const line = reviewed.get(holder.transaction.transactionKey);
    if (line?.reviewed && left.has(line) && isOpen(holder)) pair(line, holder, line.reviewed.status);
  }

  let [agree, differ] = [0, 0];
  for (const line of left) {
    const stored = underNumber(line);
    if (stored.length === 0) continue;
    if (stored.some((holder) => saysSame(line, holder))) agree++;
    else if (!stored.some((holder) => mayBeChanged(line, holder))) differ++;
  }
  // Whether the line's number says nothing of which transaction it is.
  const isCounted = ({ identity }: Line) => identity.numberId === undefined || (recheck ? identity.renumbered === true : differ > 0);

  for (const line of left) {
    const same = underNumber(line).find((holder) => isOpen(holder) && saysSame(line, holder));
    if (same) pair(line, same, 'duplicate');
  }
  const alike = new Map<string, Line[]>();
  for (const line of lines) append(alike, line.identity.id, line);
  for (const line of [...left]) {
    const own = byId.get(line.identity.ownId)?.find(isOpen);
    if (own) pair(line, own, 'duplicate');
  }
  // An id made of what a line says tells equal lines apart by their count only: any of them will do.
  for (const line of [...left]) {
    const own = (alike.get(line.identity.id) ?? []).flatMap(({ identity }) => byId.get(identity.ownId) ?? []).find(isOpen);
    if (own) pair(line, own, 'duplicate');
  }

  const byText = new Map<string, Line[]>();
  for (const line of left) if (!recheck || isCounted(line)) append(byText, says.get(line)!, line);
  if (byText.size > 0) {
    const open = [...byText.values()].flat();
    const days = open.map(({ normalized }) => Date.parse(normalized.date.slice(0, 10)));
    const range = { from: new Date(days.reduce((a, b) => Math.min(a, b))), to: new Date(days.reduce((a, b) => Math.max(a, b)) + DAY_MS) };
    // One that another line has the number, day and amount of comes last, and only for a line whose number says nothing.
    const claims = new Set([...left].flatMap((line) => underNumber(line).filter((holder) => sameAmount(line, holder) && sameDay(line, holder)).map(({ transaction }) => transaction.transactionKey)));
    const holders = await findStatementLines(em, accountKey, { ...range, amounts: open.map(({ normalized }) => normalized.amount) });
    for (const holder of [...holders].sort((a, b) => Number(claims.has(a.transaction.transactionKey)) - Number(claims.has(b.transaction.transactionKey)))) {
      if (!isOpen(holder) || !isSmallNumber(holder.id.slice(NUMBER_PREFIX.length))) continue;
      const line = transactionTexts(holder.transaction).flatMap((text) => byText.get(text) ?? []).filter((candidate) => left.has(candidate) && (isCounted(candidate) || !claims.has(holder.transaction.transactionKey)))
        .sort((a, b) => Number(b.reviewed?.matched === holder.transaction.transactionKey) - Number(a.reviewed?.matched === holder.transaction.transactionKey))[0];
      if (!line) continue;
      pair(line, holder, isCounted(line) ? 'duplicate' : 'possible_duplicate');
      if (!isCounted(line) && underNumber(line).length === 0) outcomes.get(line.key)!.otherNumber = true;
    }
  }

  if (!recheck) {
    const isLikely = differ > 0 && agree === 0 ? (line: Line, holder: SharedIdHolder) => sameAmount(line, holder) && sameDay(line, holder) : mayBeChanged;
    // A line of another day or amount gives way to one of the transaction's own, whatever its number.
    const paid = new Set([...left].map(({ normalized }) => dayAndAmount(normalized.date, normalized.amount)));
    const isRivalled = (line: Line, holder: SharedIdHolder) => !(sameDay(line, holder) && sameAmount(line, holder)) && statedAmounts(holder.transaction).some((amount) => paid.has(dayAndAmount(holder.transaction.transactionDate?.toISOString() ?? '', amount)));
    for (const line of [...left]) {
      const changed = underNumber(line).find((holder) => isOpen(holder) && isLikely(line, holder) && !isRivalled(line, holder));
      if (changed) pair(line, changed, 'possible_duplicate');
    }
  }

  for (const line of lines) {
    const outcome = outcomes.get(line.key);
    if (line.importedAs !== undefined || outcome?.status === 'duplicate') continue;
    const { id, numberId, ownId } = line.identity;
    const externalId = [...(numberId ? [numberId] : []), ownId, ...(alike.get(id) ?? []).map((other) => other.identity.ownId)].find((candidate) => !taken.has(candidate)) ?? ownId;
    taken.add(externalId);
    outcomes.set(line.key, { externalId, matched: outcome?.matched ?? null, otherNumber: outcome?.otherNumber, status: outcome?.status ?? 'new' });
  }
  if (!recheck) for (const outcome of outcomes.values()) outcome.renumbered = differ > 0;
  return outcomes;
}

/** What a line's number is stored behind. */
const NUMBER_PREFIX = 'ref:';

const dayAndAmount = (date: string, amount: number) => `${date.slice(0, 10)}|${roundMoney(amount, 2)}`;
const lineText = (date: string, amount: number, text: string) => JSON.stringify([date.slice(0, 10), roundMoney(amount, 2), text.toLowerCase()]);

function append<Key, Value>(groups: Map<Key, Value[]>, key: Key, value: Value): void {
  const group = groups.get(key);
  if (group) group.push(value);
  else groups.set(key, [value]);
}

/** What the file a transaction came from said, in each currency it may have said it. */
function transactionTexts(transaction: Transaction): string[] {
  const text = importedText(transaction);
  const day = transaction.transactionDate?.toISOString();
  return text === null || day === undefined ? [] : statedAmounts(transaction).map((amount) => lineText(day, amount, text));
}

/** Whether the transaction under a line's number can be that line, changed since: the same amount, or the same day and description. */
function mayBeChanged(line: Line, holder: SharedIdHolder): boolean {
  return sameAmount(line, holder) || (sameDay(line, holder) && importedText(holder.transaction)?.toLowerCase() === csv.bankRowText(line.normalized.description).toLowerCase());
}

const sameAmount = ({ normalized }: Line, { transaction }: SharedIdHolder) => statedAmounts(transaction).some((amount) => roundMoney(amount, 2) === roundMoney(normalized.amount, 2));
const sameDay = ({ normalized }: Line, { transaction }: SharedIdHolder) => transaction.transactionDate?.toISOString().slice(0, 10) === normalized.date.slice(0, 10);
