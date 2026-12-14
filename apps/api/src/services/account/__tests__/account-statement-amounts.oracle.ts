/**
 * This oracle owns the amounts a bank statement import reads from a CSV or spreadsheet: the
 * decimal separator `inferFormats(grid, headerRow, columns, language)` settles on, and each
 * row's `amount` from `applyStatementMapping`. It owns the amount reading those two call,
 * `parseStatementAmount` and `inferDecimalSeparator` in `services/account/account-statement-reader.ts`.
 *
 * ```ts
 * inferFormats(kuwaitiStatement, 0, columns, 'EN') // amounts 12.345, -1.250, 0.375 → decimalSeparator '.'
 * inferFormats(usWholeDollars, 0, columns, 'EN')   // amounts 1,500, -2,250, 75     → '.' (nothing decides: the person's English)
 * inferFormats(usWholeDollars, 0, columns, 'PT')   //                                → ','
 * applyStatementMapping(grid, { …, decimalSeparator: '.' }) // -12.345 → -12.345; 0.123456 → 0.1235
 * ```
 *
 * A Kuwaiti statement's `0.375` can only be a decimal (no thousands group starts with a zero),
 * so the whole file reads with a point, and `12.345` is twelve dinars, not twelve thousand.
 * Counting only amounts that end in one or two decimals misses that, and a default of "comma"
 * then reads every amount a thousand times too big.
 *
 * Two parts decide each amount. The file's decimal mark is the one its unambiguous amounts
 * state, by the decimal module's rules (both marks: the last; a repeated mark: the other one;
 * one mark not exactly three digits after one to three leading digits: that one), else the
 * decimal mark of the importing person's language. The amount is then the exact decimal read
 * with that mark, the other grouping thousands, with its sign.
 *
 * The laws:
 *
 * - Amount as written. For every statement whose amount column writes amounts in one
 *   convention (a leading or trailing minus or brackets for a negative, an optional plus, a
 *   currency symbol or code beside the number, a fraction without its leading zero), read with
 *   that convention's separator, each row's amount is the exact decimal written, with its sign,
 *   rounded only past four decimals, once, half away from zero. Unreadable rows are flagged,
 *   including malformed amounts at the end of the statement. Trailing lines without a recognizable
 *   amount are the statement footer. `@wondermoney/shared/decimal`: "1.234,56" and "1,234.56" are
 *   1234.56 in every locale. Decision by nip10 (GitHub nip10), 2026-12-04: an imported amount
 *   keeps the decimals the file states, up to the four the money columns store, and the law
 *   covers every way the reader accepts of writing a sign or a currency.
 * - Separator from the file, else the person's language. For every statement, the inferred
 *   separator is the mark its unambiguous amounts state; when none states one, the decimal
 *   mark of the importing person's language. The decimal module: an ambiguous "1.234" is
 *   settled by "the locale's decimal separator". Decision by nip10 (GitHub nip10), 2026-12-04:
 *   the statement reader decides the separator once per file by those rules, falling back to
 *   the person's language instead of a comma.
 *
 * The model reads each generated amount text with the decided mark into an exact decimal and
 * rounds it in integers; the languages' decimal marks come from CLDR (English a point;
 * Portuguese, Spanish and Italian a comma). Histories are statements of one to eight rows in
 * one convention, with amounts that vary in size, grouping, decimals (none to six), sign and
 * how it is written, currency text and the odd unreadable cell, for each of the four languages. Constructed histories reach a three-decimal statement that a
 * leading zero settles, whole numbers that nothing settles, a European statement, and amounts
 * past four decimals. The driver records `inferFormats`' separator and the mapped amounts.
 *
 * Limits. Amounts sit in one amount column; debit and credit columns, a direction column and
 * `invertAmounts` are outside. Only the amount oracle exercises a conflicting mark, using the
 * convention already selected in preview. Separator inference remains limited to one convention.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { applyStatementMapping, inferFormats } from '../account-statement-reader';

interface Amount {
  currency: Currency;
  dropZero: boolean;
  frac: string;
  grouped: boolean;
  int: number;
  negative: boolean;
  plus: boolean;
  signStyle: SignStyle;
  unreadable: null | string;
}
type Currency = '$' | '€' | 'EUR ' | 'none' | ' USD';
type Language = 'EN' | 'ES' | 'IT' | 'PT';
type SignStyle = 'brackets' | 'leading' | 'trailing';
interface StatementHistory { amounts: Amount[]; comma: boolean; language: Language; }
type StatementPlan = StatementHistory & { grid: string[][]; texts: string[]; };

const DIGIT = fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');
const UNREADABLE_TEXT = ['n/a', '12a', '?', '(1250', '1250)', '--5'];
const CONFLICTING_DECIMAL = 'opposite decimal separator';
const MALFORMED_GROUPING = '1,234,56';

const amountArb = (unreadableCells: string[]): fc.Arbitrary<Amount> => fc.record({
  currency: fc.constantFrom<Currency>('none', 'none', 'EUR ', '€', ' USD', '$'),
  dropZero: fc.boolean(),
  frac: fc.oneof(fc.string({ maxLength: 3, unit: DIGIT }), fc.string({ maxLength: 6, minLength: 4, unit: DIGIT })),
  grouped: fc.boolean(),
  int: fc.oneof(fc.integer({ max: 999, min: 0 }), fc.integer({ max: 999_999_999, min: 1 })),
  negative: fc.boolean(),
  plus: fc.boolean(),
  signStyle: fc.constantFrom<SignStyle>('leading', 'trailing', 'brackets'),
  unreadable: fc.oneof({ arbitrary: fc.constant(null), weight: 9 }, { arbitrary: fc.constantFrom(...unreadableCells), weight: 1 }),
});

const statementArb = (unreadableCells: string[]): fc.Arbitrary<StatementHistory> => fc.record({
  amounts: fc.array(amountArb(unreadableCells), { maxLength: 8, minLength: 1 }),
  comma: fc.boolean(),
  language: fc.constantFrom<Language>('EN', 'PT', 'ES', 'IT'),
});

/** Each language's decimal mark, as CLDR writes it. */
const LANGUAGE_DECIMAL: Record<Language, ',' | '.'> = { EN: '.', ES: ',', IT: ',', PT: ',' };

const marks = (comma: boolean) => (comma ? { decimal: ',' as const, group: '.' } : { decimal: '.' as const, group: ',' });

function magnitudeText(a: Amount, comma: boolean): string {
  const { decimal, group } = marks(comma);
  const int = a.grouped ? String(a.int).replace(/\B(?=(\d{3})+(?!\d))/g, group) : String(a.int);
  if (!a.frac) return int;
  return `${a.dropZero && a.int === 0 ? '' : int}${decimal}${a.frac}`;
}

/** The whole cell: the sign as this amount writes it, then its currency text; or the unreadable text. */
function cellText(a: Amount, magnitude: string, comma: boolean): string {
  if (a.unreadable === CONFLICTING_DECIMAL) return comma ? '0.50' : '0,50';
  if (a.unreadable !== null) return a.unreadable;
  const signed = !a.negative
    ? `${a.plus ? '+' : ''}${magnitude}`
    : a.signStyle === 'leading'
      ? `-${magnitude}`
      : a.signStyle === 'trailing'
        ? `${magnitude}-`
        : `(${magnitude})`;
  if (a.currency === 'none') return signed;
  return a.currency.startsWith(' ') ? `${signed}${a.currency}` : `${a.currency}${signed}`;
}

const resolve = (h: StatementHistory): StatementPlan => {
  // The models know which amounts were written. The grid retains the unreadable cell's original text.
  const texts = h.amounts.map((a) => (a.unreadable === null ? magnitudeText(a, h.comma) : ''));
  const grid = [
    ['Date', 'Description', 'Amount'],
    ...h.amounts.map((a, i) => [`2026-03-${String(i + 1).padStart(2, '0')}`, `Shop ${i}`, cellText(a, texts[i] ?? '', h.comma)]),
  ];
  return { ...h, grid, texts };
};

// ---------------------------------------------------------------------------------------
// The model.
// ---------------------------------------------------------------------------------------

type Reading = 'ambiguous' | 'states nothing' | { states: ',' | '.' };

function decidedMark(plan: StatementPlan): ',' | '.' {
  for (const text of plan.texts) {
    const reading = readingOf(text);
    if (typeof reading === 'object') return reading.states;
  }
  return LANGUAGE_DECIMAL[plan.language];
}

/** What one magnitude says about the decimal mark on its own, by the decimal module's rules. */
function readingOf(text: string): Reading {
  const dots = text.split('.').length - 1;
  const commas = text.split(',').length - 1;
  if (dots === 0 && commas === 0) return 'states nothing';
  if (dots > 0 && commas > 0) return { states: text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ',' };
  const mark = dots > 0 ? '.' : ',';
  if (dots + commas > 1) return { states: mark === '.' ? ',' : '.' };
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(text) ? 'ambiguous' : { states: mark };
}

/** The amount read with `mark` as the decimal, rounded once to four decimals, half away from zero. */
function exactAmount(text: string, mark: ',' | '.', negative: boolean): number {
  const group = mark === '.' ? ',' : '.';
  const [int, frac = ''] = text.split(group).join('').split(mark);
  let scaled = BigInt(`${int}${frac.slice(0, 4).padEnd(4, '0')}`);
  if ((frac[4] ?? '0') >= '5') scaled += BigInt(1);
  if (scaled === BigInt(0)) return 0;
  const ten4 = BigInt(10_000);
  return Number(`${negative ? '-' : ''}${scaled / ten4}.${String(scaled % ten4).padStart(4, '0')}`);
}

const COLUMNS = { amount: 2, date: 0, description: 1 };

function reached(plan: StatementPlan): string[] {
  const states = new Set<string>([plan.language]);
  const readings = plan.texts.map(readingOf);
  const decides = readings.some((r) => typeof r === 'object');
  if (!decides) states.add('nothing decides');
  plan.amounts.forEach((a, i) => {
    if (a.frac.length === 3) states.add('three decimals');
    if (a.frac.length > 4) states.add('more than four decimals');
    if (a.frac && plan.comma) states.add('comma decimals');
    if (a.grouped && a.int >= 1000) states.add('grouped thousands');
    if (a.negative) states.add('negative');
    if (readings[i] === 'ambiguous' && decides) states.add('ambiguous, decided by the file');
    if (a.unreadable !== null) states.add('unreadable cell');
    else {
      if (a.negative && a.signStyle !== 'leading') states.add(a.signStyle === 'brackets' ? 'brackets' : 'trailing minus');
      if (!a.negative && a.plus) states.add('plus sign');
      if (a.currency !== 'none') states.add('currency text');
      if (a.dropZero && a.int === 0 && a.frac) states.add('no leading zero');
    }
  });
  return [...states];
}

const STATES = [
  'nothing decides',
  'three decimals',
  'more than four decimals',
  'comma decimals',
  'grouped thousands',
  'negative',
  'ambiguous, decided by the file',
  'brackets',
  'trailing minus',
  'plus sign',
  'currency text',
  'no leading zero',
  'unreadable cell',
  'EN',
  'PT',
];

const amount = (int: number, frac: string, negative: boolean, grouped: boolean, style: Partial<Amount> = {}): Amount => ({
  currency: 'none',
  dropZero: false,
  frac,
  grouped,
  int,
  negative,
  plus: false,
  signStyle: 'leading',
  unreadable: null,
  ...style,
});
const base = (g: StatementHistory) => g.amounts[0]?.int ?? 0;

const constructed = [
  {
    enters: ['three decimals', 'ambiguous, decided by the file', 'negative', 'EN'],
    name: 'a Kuwaiti statement',
    // 12.345 and -1.250 could group thousands; 0.375 cannot, so the file reads with a point.
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [amount(10 + (base(g) % 90), '345', false, false), amount(1 + (base(g) % 9), '250', true, false), amount(0, '375', false, false)],
      comma: false,
      language: 'EN',
    }),
  },
  {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [amount(1000 + (base(g) % 9000), '', false, true), amount(1 + (base(g) % 999), '', true, false)],
      comma: false,
      language: 'EN',
    }),
    enters: ['nothing decides', 'grouped thousands', 'EN'],
    name: 'whole numbers, nothing decides',
  },
  {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [amount(1000 + (base(g) % 9_000_000), '56', true, true), amount(1 + (base(g) % 999), '5', false, false)],
      comma: true,
      language: 'PT',
    }),
    enters: ['comma decimals', 'grouped thousands', 'negative', 'PT'],
    name: 'a European statement',
  },
  {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [amount(1 + (base(g) % 999), '12345', true, false)],
      comma: false,
      language: g.language,
    }),
    enters: ['more than four decimals', 'negative'],
    name: 'past four decimals',
  },
  {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [amount(1000 + (base(g) % 9000), '50', true, false), amount(1 + (base(g) % 999), '05', false, false)],
      comma: false,
      language: 'EN',
    }),
    enters: ['EN'],
    name: 'plain two-decimal amounts',
  },
  {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [
        amount(1 + (base(g) % 999), '25', true, false, { currency: 'EUR ', signStyle: 'brackets' }),
        amount(0, '5', true, false, { currency: ' USD', dropZero: true, signStyle: 'trailing' }),
        amount(1 + (base(g) % 99), '', false, false, { unreadable: 'n/a' }),
        amount(1 + (base(g) % 999), '75', false, false, { currency: '€', plus: true }),
      ],
      comma: false,
      language: 'EN',
    }),
    enters: ['brackets', 'trailing minus', 'plus sign', 'currency text', 'no leading zero', 'unreadable cell', 'negative'],
    name: 'every way of writing a sign',
  },
  {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [amount(1000 + (base(g) % 9000), '', false, true), amount(1 + (base(g) % 999), '', true, false)],
      comma: false,
      language: 'PT',
    }),
    enters: ['nothing decides', 'grouped thousands', 'PT'],
    name: 'whole numbers, nothing decides, Portuguese',
  },
];

const histories = { arbitrary: statementArb(UNREADABLE_TEXT), constructed, fixedSeeds: [1, 2, 3], measured: ['ES', 'IT'], runs: 100, states: [...STATES] };
const amountHistories = {
  ...histories,
  arbitrary: statementArb([...UNREADABLE_TEXT, CONFLICTING_DECIMAL, MALFORMED_GROUPING]),
  constructed: [...constructed, {
    build: (g: StatementHistory): StatementHistory => ({
      amounts: [
        amount(1 + (base(g) % 999), '25', true, false),
        ...['n/a', '12a', '?', '(1250', '--5'].map((unreadable) => amount(0, '', false, false, { unreadable })),
        amount(1 + (base(g) % 999), '75', false, false),
        amount(0, '', false, false, { unreadable: CONFLICTING_DECIMAL }),
      ],
      comma: false,
      language: 'EN',
    }),
    enters: ['unreadable cell', 'EN'],
    name: 'unreadable cells and a conflicting decimal mark',
  }],
};

const AS_WRITTEN = 'amount as written';
const SEPARATOR = 'separator from the file, else the person\'s language';

oracleProperty<StatementHistory, { amounts: number[]; invalid: number }, StatementPlan>({
  // Refusing a cell that is plainly not a number before reading it is a shortcut worth keeping.
  calibrations: [
    {
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === 'amounts' && Array.isArray(o.value) ? { ...o, value: o.value.map((v: unknown) => (v as number) * 1000) } : o)),
      history: { constructed: 'plain two-decimal amounts' },
      law: AS_WRITTEN,
      name: 'a thousand times off',
    },
  ],
  check: (_plan, observations, expected) =>
    differs('invalid', AS_WRITTEN, observations.find((o) => o.checkpoint === 'invalid')?.value, expected.invalid) ??
    differs('amounts', AS_WRITTEN, observations.find((o) => o.checkpoint === 'amounts')?.value, expected.amounts) ??
    pass,
  driver: (plan, observe) => {
    try {
      const applied = applyStatementMapping(plan.grid, {
        columns: COLUMNS,
        dateFormat: 'YMD',
        decimalSeparator: plan.comma ? ',' : '.',
        headerRowIndex: 0,
        invertAmounts: false,
      });
      observe('amounts', applied.rows.map((row) => (row.amount === 0 ? 0 : row.amount)));
      observe('invalid', applied.invalid.length);
    } catch (error) {
      observe('amounts', { threw: String(error) });
    }
  },
  histories: amountHistories,

  id: 'statement amounts: amount as written',
  law: {
    authority:
      'packages/shared lib/decimal/index.ts documents exact values and grouping. applyStatementMapping documents how a dated malformed amount differs from a footer. The import review decision marks malformed rows unreadable and keeps valid rows. Decision by nip10 (GitHub nip10), 2026-12-04: amounts keep up to four decimals and the law covers accepted signs and currencies.',
    limits: 'One amount column, no direction column and no invertAmounts; the separator is given, as when the person confirms the preview. Which separator to infer is the next law.',
    statement:
      'Read each valid amount according to the selected convention, preserving signs and rounding only past four decimals, once, half away from zero. Report unreadable cells as invalid. Dated rows with malformed grouping or a conflicting decimal mark remain transactions. Trailing lines without a recognizable amount are the statement footer.',
  },
  model: (plan) => {
    const lastTransaction = plan.amounts.findLastIndex(({ unreadable }) => unreadable === null || unreadable === CONFLICTING_DECIMAL || unreadable === MALFORMED_GROUPING);
    return {
      amounts: plan.amounts.flatMap((a, i) => (a.unreadable === null ? [exactAmount(plan.texts[i] ?? '', plan.comma ? ',' : '.', a.negative)] : [])),
      invalid: plan.amounts.slice(0, lastTransaction + 1).filter((a) => a.unreadable !== null).length,
    };
  },
  owns: [
    'src/services/account/account-statement-reader.ts#parseStatementAmount',
    'src/services/account/account-statement-reader.ts#inferDecimalSeparator',
  ],
  reached: (plan) => reached(plan),
  resolve,
  work: { ratio: 1.03 },
});

oracleProperty<StatementHistory, ',' | '.', StatementPlan>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: ',' })),
      history: { constructed: 'plain two-decimal amounts' },
      law: SEPARATOR,
      name: 'the comma default',
    },
  ],
  check: (_plan, observations, expected) =>
    differs('separator', SEPARATOR, observations.find((o) => o.checkpoint === 'separator')?.value, expected) ?? pass,
  driver: (plan, observe) => {
    // The language is the person importing the statement.
    try {
      observe('separator', inferFormats(plan.grid, 0, COLUMNS, plan.language).decimalSeparator);
    } catch (error) {
      observe('separator', { threw: String(error) });
    }
  },
  histories,
  id: 'statement amounts: separator from the file, else the person\'s language',
  law: {
    authority:
      'packages/shared lib/decimal/index.ts module comment: an ambiguous "1.234" is settled by "the locale\'s decimal separator". Decision by nip10 (GitHub nip10), 2026-12-04: the statement reader decides the separator once per file by those rules, falling back to the person\'s language instead of a comma.',
    limits: 'Statements in one convention, so their amounts never state different marks.',
    statement:
      'For every statement, inferFormats settles on the decimal mark its unambiguous amounts state; when none states one, on the decimal mark of the importing person\'s language.',
  },
  model: (plan) => decidedMark(plan),
  owns: [
    'src/services/account/account-statement-reader.ts#parseStatementAmount',
    'src/services/account/account-statement-reader.ts#inferDecimalSeparator',
  ],
  reached: (plan) => reached(plan),
  resolve,
});
