import { raw } from '@mikro-orm/core';

/**
 * Inputs the AI categoriser must never be asked about.
 *
 * A cash withdrawal and a person-to-person transfer carry no information about
 * what the money was spent on — the category is unknowable from the description
 * by construction, so any answer the model gives is invented. It gave them
 * anyway, confidently, and write mode applied the results: measured on
 * production 2026-08-23, 14.9% of applied writes at 0.70 confidence landed on
 * one of these (`ATM withdrawal at BPI Braga → FUEL`, `Transfer via MB Way to
 * Monica Pinto → CAFE_RESTAURANTS_BARS`, `Transfer to Fabio Costa €3,000 →
 * CAFE_RESTAURANTS_BARS`).
 *
 * No confidence threshold fixes this, which is why the filter is here at
 * candidate selection rather than at apply time — skipping them before the model
 * call also saves the tokens.
 *
 * The bank descriptions are Portuguese-first with an English-normalised variant
 * alongside, so both spellings are matched.
 */

/*
 * The markers are regular expression sources, matched without regard to case both here (`RegExp`)
 * and by PostgreSQL (`~*`, `categorisableByDescriptionWhere`), so the two must read them alike. Each
 * engine has its own idea of `\b`, `\s` and `\d` outside ASCII, and PostgreSQL's idea of an accented
 * letter's case depends on the database's locale: these spell all of that out instead.
 */
const SPACES = String.raw`[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]`;
const WORD_START = '(?:^|[^A-Za-z0-9_ß])';
const WORD_END = '(?:[^A-Za-z0-9_ß]|$)';

/**
 * Cash withdrawals: `LEV ATM 3170 BPI ...`, `LEVANT Ecomarche ...`,
 * `Levantamento Pingo Doce`, and the bare `LEV <reference>` form Portuguese
 * banks use for a withdrawal at a merchant terminal (`LEV 8442573.89 Shop Serra
 * Nova`). `LEV` is only treated as a marker when followed by `ATM` or a
 * reference number, so it can't swallow a merchant whose name starts with it.
 *
 * `LEVANT` is a prefix match, so it covers `LEVANTAMENTO` too.
 */
const CASH_WITHDRAWAL = `${WORD_START}(?:LEV${SPACES}+(?:ATM|[0-9])|LEVANT|ATM${SPACES}+WITHDRAWAL)`;

/**
 * Value moved between people or accounts: MB Way, SEPA transfers, standing
 * orders, and the `Trsf.p/Ferias`-style self-transfers to a savings pot.
 */
const TRANSFER = `${WORD_START}(?:MB${SPACES}*WAY|TRF|TRSF|TRANSFER|TRANSFER[EÊê]NCIA|ORDEM${SPACES}+PERMANENTE|PERMANENT${SPACES}+ORDER)${WORD_END}`;

const UNCATEGORISABLE = `${CASH_WITHDRAWAL}|${TRANSFER}`;
// eslint-disable-next-line regexp/no-dupe-characters-character-class, regexp/prefer-d, regexp/prefer-w -- spelled out for PostgreSQL, see above.
const UNCATEGORISABLE_PATTERN = new RegExp(UNCATEGORISABLE, 'i');

/**
 * True when the transaction's description identifies it as a withdrawal or a
 * transfer, and therefore as something no categoriser can legitimately label.
 *
 * Both the cleaned and the raw bank description are checked — normalisation
 * rewrites some of these strings and drops the marker from one but not the
 * other (`LEV ATM 3170 BESCL Moura` becomes `ATM Withdrawal at BESCL Moura`).
 */
export function isUncategorisableByDescription(
  transaction: Readonly<{ description?: null | string; descriptionDirty?: null | string }>,
): boolean {
  return UNCATEGORISABLE_PATTERN.test(`${transaction.description ?? ''}\n${transaction.descriptionDirty ?? ''}`);
}

/**
 * The opposite of {@link isUncategorisableByDescription} as a MikroORM `where` entry on the
 * `Transaction` root, for a query that reads a limited page: rows left out after the limit would
 * fill it. A fresh raw fragment per call, as MikroORM requires.
 */
export function categorisableByDescriptionWhere(): Record<string, unknown> {
  const haystack = (alias: string) => `(coalesce("${alias}"."description", '') || chr(10) || coalesce("${alias}"."description_dirty", ''))`;
  return { [raw((alias: string) => `${haystack(alias)} !~* ?`, [UNCATEGORISABLE])]: true };
}
