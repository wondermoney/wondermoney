import { GENERIC_WORDS, merchantWords } from '@service/transaction-import/likely-duplicate-match';
import { roundMoney } from '@utils/money';

import { normalizeMerchantForMatch } from './merchant-normalization';

/**
 * Pending→posted matching.
 *
 * When a booked transaction arrives, it may be the settled form of an earlier PENDING row on the
 * same account — usually with a different provider id and date, sometimes a slightly different
 * amount or merchant name. Matching them lets us promote the pending row in place (preserving the
 * user's edits, category and recurring links) instead of leaving a ghost pending + a duplicate
 * booked row.
 *
 * This module is the *decision* only — deliberately pure and conservative, because a false
 * promotion silently rewrites the wrong transaction's money. It runs two passes:
 *
 *   1. exact — same signed amount (rounded to the currency minor unit), same currency, the same
 *      normalised counterparty when both sides have one, dates within a ±N day window. One case
 *      more: a row whose counterparty is bank text (`counterpartyFromText`: a pending the bank
 *      sent without a creditor is stored under its remittance, "COMPRA 4321 PINGO DOCE LISBOA",
 *      which carries bank filler)
 *      agrees with a real counterparty ("Pingo Doce") whose every word is in that text or in
 *      another name of the row (`otherNames`). Two real counterparties are compared as they are.
 *   2. loose — only when the exact pass found nothing: same sign and currency, amount within 20%
 *      of the pending authorization (or a small absolute margin), and a normalised counterparty
 *      on both sides that matches. Amount alone is never enough.
 *
 * Both passes require a SINGLE candidate — if two pending rows match, we refuse and flag
 * `ambiguous` rather than guess (mirrors the categorization service's ambiguity handling).
 */

/** The audit `source` of a promotion a sync applied (not a dry run's). */
export const PROMOTION_SOURCE = 'pending-reconciliation';

export interface MatchableTransaction {
  counterparty?: null | string;
  currencyCode: string;
  /** The counterparty is bank text (a remittance line), not a party's name; see the module docblock. */
  counterpartyFromText?: boolean;
  /** Other text the row goes by (its description), compared only when its counterparty is bank text. */
  otherNames?: (null | string | undefined)[];
  settlementAmount: number;
  /** The amount the person sees, when they may have edited it; `settlementAmount` is the bank's. */
  shownAmount?: number;
  transactionDate: Date;
  transactionKey?: number;
}

export interface MatchOptions {
  /** ± days the pending and posted transactionDate may differ. Default 5. */
  dateWindowDays?: number;
  /** Loose pass: maximum absolute difference in major units. Default 1. */
  looseAbsoluteMargin?: number;
  /** Loose pass: maximum relative difference from the pending amount. Default 0.2 (20%). */
  looseAmountPercent?: number;
  /** Currency minor-unit decimal places used to round amounts before comparison. Default 2. */
  minorUnitDecimals?: number;
}

/** Which pass found the candidate. Recorded on the audit entry. */
export type PendingMatchPass = 'exact' | 'loose';

/** The public result shape of the exact-only matcher (kept stable for callers and tests). */
export type PendingMatchResult<T> =
  | { candidates: T[]; status: 'ambiguous' }
  | { pending: T; status: 'promote' }
  | { status: 'no_match' };

/** The detailed result, including the pass and the amount difference for the audit trail. */
export type PendingMatchOutcome<T> =
  | { amountDifference: number; pass: PendingMatchPass; pending: T; status: 'promote' }
  | { candidates: T[]; pass: PendingMatchPass; status: 'ambiguous' }
  | { status: 'no_match' };

/** How many days apart a pending row and its booked version may be dated. */
export const DEFAULT_DATE_WINDOW_DAYS = 5;
const DEFAULT_LOOSE_ABSOLUTE_MARGIN = 1;
const DEFAULT_LOOSE_AMOUNT_PERCENT = 0.2;
const DEFAULT_MINOR_UNIT_DECIMALS = 2;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Exact-pass matcher. Kept as the narrow, exact-only entry point; `findPendingMatch` adds the
 * loose pass on top.
 */
export function findPromotablePendingMatch<T extends MatchableTransaction>(
  booked: MatchableTransaction,
  pendings: T[],
  options?: MatchOptions,
): PendingMatchResult<T> {
  const result = findPendingMatchInPass(booked, pendings, 'exact', options);
  if (result.status === 'ambiguous') return { candidates: result.candidates, status: 'ambiguous' };
  if (result.status === 'promote') return { pending: result.pending, status: 'promote' };
  return { status: 'no_match' };
}

/** Exact pass first; the loose pass only when the exact pass found nothing. */
export function findPendingMatch<T extends MatchableTransaction>(
  booked: MatchableTransaction,
  pendings: T[],
  options?: MatchOptions,
): PendingMatchOutcome<T> {
  const exact = findPendingMatchInPass(booked, pendings, 'exact', options);
  if (exact.status !== 'no_match') return exact;
  return findPendingMatchInPass(booked, pendings, 'loose', options);
}

/** Run one pass. The planner calls this directly so it can run every exact match before any loose one. */
export function findPendingMatchInPass<T extends MatchableTransaction>(
  booked: MatchableTransaction,
  pendings: T[],
  pass: PendingMatchPass,
  options?: MatchOptions,
): PendingMatchOutcome<T> {
  const dateWindowDays = options?.dateWindowDays ?? DEFAULT_DATE_WINDOW_DAYS;
  const decimals = options?.minorUnitDecimals ?? DEFAULT_MINOR_UNIT_DECIMALS;
  const candidates = pendings.filter((pending) =>
    pass === 'exact'
      ? isExactMatch(booked, pending, dateWindowDays, decimals)
      : isLooseMatch(booked, pending, dateWindowDays, decimals, options),
  );

  if (candidates.length === 0) return { status: 'no_match' };
  if (candidates.length > 1) return { candidates, pass, status: 'ambiguous' };

  const [pending] = candidates;
  if (!pending) return { status: 'no_match' };
  return {
    amountDifference: amountDifference(booked.settlementAmount, pending.settlementAmount, decimals),
    pass,
    pending,
    status: 'promote',
  };
}

function amountDifference(bookedAmount: number, pendingAmount: number, decimals: number): number {
  return roundTo(Math.abs(bookedAmount - pendingAmount), decimals);
}

function isExactMatch(booked: MatchableTransaction, pending: MatchableTransaction, dateWindowDays: number, decimals: number): boolean {
  if (booked.currencyCode !== pending.currencyCode) return false;
  if (roundTo(booked.settlementAmount, decimals) !== roundTo(pending.settlementAmount, decimals)) return false;
  if (booked.counterparty && pending.counterparty && !counterpartiesAgree(booked, pending)) return false;
  return withinDateWindow(booked, pending, dateWindowDays);
}

function isLooseMatch(booked: MatchableTransaction, pending: MatchableTransaction, dateWindowDays: number, decimals: number, options?: MatchOptions): boolean {
  if (booked.currencyCode !== pending.currencyCode) return false;
  // Never promote on amount alone: both sides must name the same merchant after normalisation.
  if (!booked.counterparty || !pending.counterparty) return false;
  if (!sameName(booked.counterparty, pending.counterparty)) return false;

  const bookedAmount = roundTo(booked.settlementAmount, decimals);
  const pendingAmount = roundTo(pending.settlementAmount, decimals);
  if (Math.sign(bookedAmount) !== Math.sign(pendingAmount)) return false;
  if (!withinLooseAmount(bookedAmount, pendingAmount, options)) return false;
  return withinDateWindow(booked, pending, dateWindowDays);
}

/**
 * Whether a stored row's counterparty is bank text rather than a party's name: the merchant reads like
 * a bank line, with filler such as `COMPRA`, `MB WAY` or `TRF` (`hasBankFiller`), and the description
 * is that same text or empty (the sync drops a description that opens with bank filler). A row with a
 * creditor and a remittance line stores two different texts. A number or a one-letter word is no
 * filler: "7-Eleven", "24 Horas" and "C&A" are names.
 */
export function counterpartyFromText(merchant: null | string | undefined, description: null | string | undefined): boolean {
  if (!merchant) return false;
  const normalised = normalizeMerchantForMatch(merchant);
  if (!normalised) return false;
  if (description?.trim() && normalizeMerchantForMatch(description) !== normalised) return false;
  return hasBankFiller(merchant);
}

/**
 * Whether bank text names a party: every word of the party's name (`merchantWords`) is a word of one
 * of the texts. A name with no such word names nobody.
 */
export function namedInText(party: null | string | undefined, texts: (null | string | undefined)[]): boolean {
  const words = merchantWords(party);
  if (words.size === 0) return false;
  return texts.some((text) => {
    const textWords = merchantWords(text);
    return [...words].every((word) => textWords.has(word));
  });
}

/**
 * Whether two rows name the same counterparty: some name of one (its merchant, its description)
 * matches some name of the other once normalised. Two rows with no name at all agree; a row with a
 * name and one without do not.
 */
export function namesAgree(left: (null | string | undefined)[], right: (null | string | undefined)[]): boolean {
  const normalised = (names: (null | string | undefined)[]) => names.flatMap((name) => (name?.trim() ? [normalizeMerchantForMatch(name)] : [])).filter(Boolean);
  const a = normalised(left); const b = normalised(right);
  if (a.length === 0 || b.length === 0) return a.length === b.length;
  return a.some((name) => b.includes(name));
}

/**
 * The words that mark a line the bank wrote: the import's bank filler (`GENERIC_WORDS`: `COMPRA`,
 * `MB WAY`, `TRF`, ...) and the labels the sync's description cleaning knows
 * (`transaction-metadata-enrichment.service.ts`: `PAG`, `DD`, `SEPA`, `PYMT`), with the Portuguese
 * and Spanish phone transfers written as one word (`MBWAY`, `BIZUM`).
 */
const BANK_TEXT_WORDS = new Set([...GENERIC_WORDS, 'bizum', 'dd', 'mbway', 'pag', 'pymt', 'sepa']);

/**
 * Whether a name carries bank filler (`COMPRA 4321 PINGO DOCE`, `MBWAY 912345678 JOAO`, `PAG SERV
 * 21312 EDP`): the mark of a line the bank wrote, which a party's name ("7-Eleven", "24 Horas",
 * "C&A") lacks. `way` counts only after `mb`, so "Milky Way" carries none.
 */
export function hasBankFiller(name: null | string | undefined): boolean {
  if (!name) return false;
  const words = normalizeMerchantForMatch(name).split(' ');
  return words.some((word, index) => BANK_TEXT_WORDS.has(word) && (word !== 'way' || words[index - 1] === 'mb'));
}

/** Exact-pass counterparty agreement for two present counterparties; see the module docblock. */
function counterpartiesAgree(booked: MatchableTransaction, pending: MatchableTransaction): boolean {
  if (sameName(booked.counterparty, pending.counterparty)) return true;
  // A missing flag is a party's name, as `false` is: two such names are compared as they are.
  if (Boolean(booked.counterpartyFromText) === Boolean(pending.counterpartyFromText)) return false;
  const [named, text] = booked.counterpartyFromText ? [pending, booked] : [booked, pending];
  return namedInText(named.counterparty, [text.counterparty, ...(text.otherNames ?? [])]);
}

/** Whether two names are the same once normalised; a name that normalises to nothing names nobody. */
function roundTo(value: number, decimals: number): number {
  // RAD-audit: float compare could miss a legitimate pending/posted match. Exact.
  return roundMoney(value, decimals);
}

function sameName(a: null | string | undefined, b: null | string | undefined): boolean {
  const left = a ? normalizeMerchantForMatch(a) : '';
  return left !== '' && left === (b ? normalizeMerchantForMatch(b) : '');
}

function withinDateWindow(booked: MatchableTransaction, pending: MatchableTransaction, dateWindowDays: number): boolean {
  const daysApart = Math.abs(booked.transactionDate.getTime() - pending.transactionDate.getTime()) / MS_PER_DAY;
  return daysApart <= dateWindowDays;
}

function withinLooseAmount(bookedAmount: number, pendingAmount: number, options?: MatchOptions): boolean {
  const percent = options?.looseAmountPercent ?? DEFAULT_LOOSE_AMOUNT_PERCENT;
  const margin = options?.looseAbsoluteMargin ?? DEFAULT_LOOSE_ABSOLUTE_MARGIN;
  const difference = Math.abs(bookedAmount - pendingAmount);
  // The pending amount is the authorization the user saw; a settled amount within 20% of it (or a
  // small absolute margin) is a plausible tip/FX adjustment.
  return difference <= Math.abs(pendingAmount) * percent || difference <= margin;
}
