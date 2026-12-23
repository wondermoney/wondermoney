import type { Transaction, TransactionsParserResult } from './types';

/** Characters of a description that go into an id, which is stored in 255 with the shared id before it. */
const ID_TEXT_LENGTH = 150;

/** Between a shared id and the rest of a row's own id. Base64, which the shared id is written in, never has it. */
export const OWN_ID_SEPARATOR = '#';

/** A description as ids and comparisons take it: single spaces, shortened by characters rather than UTF-16 units. */
export function bankRowText(description: string | null | undefined): string {
  return Array.from(String(description ?? '').replace(/\s+/g, ' ').trim()).slice(0, ID_TEXT_LENGTH).join('').trim();
}

/**
 * Tells apart the rows of a bank statement with the same date and amount, which
 * `generateInternalTransactionId` gives one id. The first keeps that id, the one it was always
 * imported under; each other takes its own, made of its description and of which repeat of that
 * description it is, never of its place in the file. Every row carries both ids, since which of
 * them the account holds depends on the files imported before: the import settles it against the
 * stored transactions (the API's `shared-import-ids.ts`).
 */
export function tellRepeatedRowsApart(rows: Omit<Transaction, 'sharedIdentity'>[]): TransactionsParserResult {
  const shared = new Set<string>();
  const repeats = new Map<string, number>();
  return rows.map((row) => {
    const id = row.internalTransactionId;
    const text = bankRowText(row.descriptionDirty);
    const key = JSON.stringify([id, text]);
    const repeat = (repeats.get(key) ?? 0) + 1;
    repeats.set(key, repeat);
    const ownId = [id, repeat, text].join(OWN_ID_SEPARATOR);
    const first = !shared.has(id);
    shared.add(id);
    return { ...row, internalTransactionId: first ? id : ownId, sharedIdentity: { basis: 'date-amount', id, ownId } };
  });
}
