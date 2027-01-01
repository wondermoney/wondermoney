import type { EntityManager } from '@mikro-orm/postgresql';
import { csv, type transactionImport } from '@wondermoney/shared';

import type { Transaction } from '@entity/Transaction';
import { bankDateOf } from '@service/transaction/bank-transaction-date';
import { findStatementLines, findTransactionsUnderLineIds, type SharedIdHolder } from '@service/transaction/transaction-dedup.service';
import { roundMoney } from '@utils/money';
import { restartEvidence, type RestartEvidence } from '@utils/restarted-numbers';
import { isSmallNumber } from '@utils/small-number';

import { importedText, statedAmounts } from './imported-transaction';
import type { SharedIdOutcome, SharedIdRow } from './shared-import-ids';

/**
 * Which stored transaction each line of a statement is, when the file gives no id that is surely the
 * bank's: none at all, or only small plain numbers (`isSmallNumber`). Such a number may be the bank's
 * own, or may count the rows of this one file and start again in the next. Which it is, the whole
 * file decides (`restartEvidence`). In a review only clear evidence counts: with thin evidence the
 * person sees what may be stored. An import in one step (`oneStep`) shows nobody, so there thin
 * evidence counts too, and a line that says what is stored is left out. In this order, a line is:
 *
 *   1. the transaction under its number that says the same (day, amount, description), or one that
 *      does under an id made of it: a `duplicate`.
 *   2. unless the numbers started again, the one under its number, whatever the bank has changed
 *      since: a `possible_duplicate`.
 *   3. one that says the same under another small number: a `duplicate` when the numbers started
 *      again or the line has none. Otherwise a `possible_duplicate`, which an import in one step
 *      takes in when no transaction has its number, as a bank's own numbers tell two equal payments
 *      apart. That holds beside a line the bank changed under that number too: either may be it.
 *   4. when the numbers started again, the one under its number with its day and amount: a
 *      `possible_duplicate`, as the bank may have renamed it.
 *
 * A line whose id has no digit, among small numbers, sums up the file (`TOTAL`): new, but left out
 * unless the person includes it (`isSummary`).
 *
 * Each transaction answers for one line, so equal lines are counted. A line left takes its number as
 * its id while that is free, else the id made of what it says.
 *
 * The commit settles the lines it writes again (`recheck`), with those that say the same, as other
 * imports may have stored transactions since the review. It keeps what the review matched. When a
 * number or what a line says has been stored since, the whole file decides again (`decide`), and the
 * numbers started again if either answer says so. Thin evidence counts here, as nobody would see a
 * line left out now. Unless they did, a line whose number was free is the transaction that has it now.
 */

type Line = SharedIdRow & { identity: transactionImport.SharedImportIdentity };

/**
 * Whether the numbers of a whole file started again, at the commit: `isRestarted` tells it from the
 * file's rows, as the account is now. One answer serves the file's chunks while it holds.
 */
export type DecideForFile = (isRestarted: (rows: readonly SharedIdRow[]) => Promise<boolean>) => Promise<boolean>;

/** Ids per query, well under the parameters Postgres takes. */
const LOOKUP_BATCH = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function settleStatementLines(em: Pick<EntityManager, 'find'>, accountKey: number, lines: readonly Line[], { decide = (isRestarted) => isRestarted(lines), oneStep = false, recheck = false }: { decide?: DecideForFile; oneStep?: boolean; recheck?: boolean } = {}): Promise<Map<number, SharedIdOutcome>> {
  const outcomes = new Map<number, SharedIdOutcome>();
  if (lines.length === 0) return outcomes;
  const byId = await holdersUnder(em, accountKey, lines.flatMap(({ identity }) => [identity.ownId, ...(identity.formerIds ?? []), ...(identity.numberId ? [identity.numberId] : [])]));
  const taken = new Set([...byId.values()].flat().flatMap(({ transaction }) => [transaction.internalTransactionId, transaction.nordigenInternalTransactionId]));

  const answered = new Set(lines.flatMap(({ importedAs }) => importedAs ?? []));
  const isOpen = ({ transaction }: SharedIdHolder) => !answered.has(transaction.transactionKey);
  const left = new Set(lines.filter(({ importedAs }) => importedAs === undefined));
  const pair = (line: Line, holder: SharedIdHolder, status: 'duplicate' | 'possible_duplicate', otherNumber?: boolean) => {
    outcomes.set(line.key, { externalId: holder.id, matched: holder.transaction.transactionKey, otherNumber, status });
    answered.add(holder.transaction.transactionKey);
    left.delete(line);
  };
  const says = new Map(lines.map((line) => [line, textOfLine(line)]));
  const underNumber = ({ identity }: Line) => (identity.numberId === undefined ? [] : byId.get(identity.numberId) ?? []);

  // What the review matched answers for no other line, whichever of the ids it is under.
  const reviewed = new Map([...left].flatMap((line) => (line.reviewed ? [[line.reviewed.matched, line] as const] : [])));
  for (const holder of [...byId.values()].flat()) {
    const line = reviewed.get(holder.transaction.transactionKey);
    if (line?.reviewed && left.has(line) && isOpen(holder)) pair(line, holder, line.reviewed.status);
  }

  for (const line of left) {
    const same = underNumber(line).find((holder) => isOpen(holder) && transactionTexts(holder.transaction).includes(says.get(line)!));
    if (same) pair(line, same, 'duplicate');
  }
  const alike = Map.groupBy(lines, ({ identity }) => identity.id);
  for (const line of [...left]) {
    const own = byId.get(line.identity.ownId)?.find(isOpen);
    if (own) pair(line, own, 'duplicate');
  }
  // An id made of what a line says tells equal lines apart by their count only: any of them will do.
  for (const line of [...left]) {
    const own = (alike.get(line.identity.id) ?? []).flatMap(({ identity }) => byId.get(identity.ownId) ?? []).find(isOpen);
    if (own) pair(line, own, 'duplicate');
  }

  // The person has seen a transaction the review showed as a possible duplicate, and chose.
  const seen = new Set(lines.flatMap(({ reviewed: match }) => (match?.status === 'possible_duplicate' ? [match.matched] : [])));
  const elsewhere = (await linesLike(em, accountKey, [...left])).filter((holder) => isOpen(holder) && !seen.has(holder.transaction.transactionKey));
  const changed = new Set<SharedIdHolder['transaction']>();
  let isRestarted = lines.some(({ identity }) => identity.renumbered === true);
  if (!isRestarted) {
    // At the commit, a number the review gave a line was free then.
    const isStoredSince = (line: Line) => underNumber(line).some(isOpen) && line.normalized.externalId === line.identity.numberId;
    const texts = new Set(elsewhere.flatMap(({ transaction }) => transactionTexts(transaction)));
    if (!recheck) {
      const evidence = evidenceOf(lines, [...byId.values()].flat(), elsewhere);
      isRestarted = evidence === 'clear' || (oneStep && evidence === 'thin');
    } else if ([...left].some((line) => isStoredSince(line) || (line.identity.numberId !== undefined && texts.has(says.get(line)!)))) {
      isRestarted = await decide(async (rows) => {
        const all = rows.flatMap((row): Line[] => (row.normalized.sharedIdentity?.basis === 'line' ? [{ ...row, identity: row.normalized.sharedIdentity }] : []));
        const written = new Set(all.flatMap(({ importedAs }) => importedAs ?? []));
        const stored = [...await holdersUnder(em, accountKey, all.flatMap(({ identity }) => identity.numberId ?? []))].flatMap(([, holders]) => holders);
        const isOthers = ({ transaction }: SharedIdHolder) => !written.has(transaction.transactionKey);
        return evidenceOf(all, stored.filter(isOthers), (await linesLike(em, accountKey, all)).filter(isOthers)) !== 'none';
      });
    }
    if (!isRestarted) {
      for (const line of [...left]) {
        const own = underNumber(line).find(isOpen);
        if (!own || (recheck && !isStoredSince(line))) continue;
        pair(line, own, 'possible_duplicate');
        changed.add(own.transaction);
      }
    }
  }

  // Whether the line's number says nothing of which transaction it is.
  const isCounted = ({ identity }: Line) => identity.numberId === undefined || isRestarted;
  const byText = Map.groupBy([...left].filter((line) => !recheck || isCounted(line)), (line) => says.get(line)!);
  // Of equal transactions, one that another line has the number, day and amount of comes last.
  const isPayment = (line: Line, holder: SharedIdHolder) => line.normalized.date.slice(0, 10) === dayOf(holder) && amountsOf(holder).includes(amountOf(line.normalized.amount));
  const claims = new Set([...left].flatMap((line) => underNumber(line).filter((holder) => isPayment(line, holder)).map(({ transaction }) => transaction.transactionKey)));
  for (const holder of elsewhere.sort((a, b) => Number(claims.has(a.transaction.transactionKey)) - Number(claims.has(b.transaction.transactionKey)))) {
    if (!isOpen(holder)) continue;
    const isReviewed = (line: Line) => Number(line.reviewed?.matched === holder.transaction.transactionKey);
    const line = transactionTexts(holder.transaction).flatMap((text) => byText.get(text) ?? []).filter((candidate) => left.has(candidate)).sort((a, b) => isReviewed(b) - isReviewed(a))[0];
    if (line) pair(line, holder, isCounted(line) ? 'duplicate' : 'possible_duplicate', !isCounted(line));
  }
  // What the transaction said before the bank changed it, now under another number: a payment like it, or it after all.
  if (!recheck) {
    for (const holder of elsewhere) {
      if (!changed.has(holder.transaction)) continue;
      const line = transactionTexts(holder.transaction).flatMap((text) => byText.get(text) ?? []).find((candidate) => left.has(candidate));
      if (line) pair(line, holder, 'possible_duplicate', true);
    }
  }

  if (isRestarted && !recheck) {
    for (const line of [...left]) {
      const renamed = underNumber(line).find((holder) => isOpen(holder) && isPayment(line, holder));
      if (renamed) pair(line, renamed, 'possible_duplicate');
    }
  }

  // The earlier reader may have treated this payment as income, or used its category as
  // its description. Give exact matches first claim. Never change the existing transaction.
  if (!recheck) {
    for (const line of left) {
      const former = line.identity.formerIds?.flatMap((id) => byId.get(id) ?? []).find(isOpen);
      if (former) pair(line, former, 'possible_duplicate');
    }
  }

  for (const line of lines) {
    const outcome = outcomes.get(line.key);
    if (line.importedAs !== undefined || outcome?.status === 'duplicate') continue;
    const { id, numberId, ownId } = line.identity;
    const externalId = [...(numberId ? [numberId] : []), ownId, ...(alike.get(id) ?? []).map((other) => other.identity.ownId)].find((candidate) => !taken.has(candidate)) ?? ownId;
    taken.add(externalId);
    outcomes.set(line.key, { externalId, isSummary: numberId !== undefined && !/\d/.test(numberId), matched: outcome?.matched ?? null, otherNumber: outcome?.otherNumber, status: outcome?.status ?? 'new' });
  }
  if (!recheck) for (const outcome of outcomes.values()) outcome.renumbered = isRestarted;
  return outcomes;
}

/** What a line's number is stored behind. */
const NUMBER_PREFIX = 'ref:';

const amountOf = (amount: number) => String(roundMoney(amount, 2));
const amountsOf = ({ transaction }: SharedIdHolder) => statedAmounts(transaction).map(amountOf);
const dayOf = ({ transaction }: SharedIdHolder) => bankDateOf(transaction)?.toISOString().slice(0, 10) ?? '';
const nameOf = (text: string) => csv.bankRowText(text).toLowerCase();
const lineText = (date: string, amount: number, text: string) => JSON.stringify([date.slice(0, 10), amountOf(amount), nameOf(text)]);
const textOfLine = ({ normalized }: Line) => lineText(normalized.date, normalized.amount, normalized.description);

/** The account's transactions under each of `ids`. */
async function holdersUnder(em: Pick<EntityManager, 'find'>, accountKey: number, ids: readonly string[]): Promise<Map<string, SharedIdHolder[]>> {
  const unique = [...new Set(ids)];
  const holders: SharedIdHolder[] = [];
  for (let start = 0; start < unique.length; start += LOOKUP_BATCH) holders.push(...await findTransactionsUnderLineIds(em, accountKey, unique.slice(start, start + LOOKUP_BATCH)));
  return Map.groupBy(holders, ({ id }) => id);
}

/** The account's transactions under a small number that say what one of `lines` does. */
async function linesLike(em: Pick<EntityManager, 'find'>, accountKey: number, lines: readonly Line[]): Promise<SharedIdHolder[]> {
  if (lines.length === 0) return [];
  const texts = new Set(lines.map(textOfLine));
  const days = lines.map(({ normalized }) => Date.parse(normalized.date.slice(0, 10)));
  const holders = await findStatementLines(em, accountKey, {
    amounts: lines.map(({ normalized }) => normalized.amount),
    from: new Date(days.reduce((a, b) => Math.min(a, b))),
    to: new Date(days.reduce((a, b) => Math.max(a, b)) + DAY_MS),
  });
  return holders.filter(({ id, transaction }) => isSmallNumber(id.slice(NUMBER_PREFIX.length)) && transactionTexts(transaction).some((text) => texts.has(text)));
}

/** What shows that the file's numbers started again: the transactions under them and those that say the same under others. */
function evidenceOf(lines: readonly Line[], underNumbers: readonly SharedIdHolder[], elsewhere: readonly SharedIdHolder[]): RestartEvidence {
  // A summary row's text is no number of a row (`TOTAL`), nor is what is stored under it.
  const isNumber = (id: string) => id.startsWith(NUMBER_PREFIX) && isSmallNumber(id.slice(NUMBER_PREFIX.length));
  const stored = new Map([...underNumbers, ...elsewhere].filter(({ id }) => isNumber(id)).map((holder) => [holder.transaction.transactionKey, holder]));
  return restartEvidence(
    lines.flatMap(({ identity, normalized }) => (identity.numberId === undefined || !isNumber(identity.numberId) ? [] : [{ amounts: [amountOf(normalized.amount)], day: normalized.date.slice(0, 10), name: nameOf(normalized.description), number: identity.numberId }])),
    [...stored.values()].map((holder) => ({ amounts: amountsOf(holder), day: dayOf(holder), name: importedText(holder.transaction)?.toLowerCase(), number: holder.id })),
    (line, holder) => line.name === holder.name,
  );
}

/** What the file a transaction came from said, in each currency it may have said it. */
function transactionTexts(transaction: Transaction): string[] {
  const text = importedText(transaction);
  const day = bankDateOf(transaction)?.toISOString();
  return text === null || day === undefined ? [] : statedAmounts(transaction).map((amount) => lineText(day, amount, text));
}
