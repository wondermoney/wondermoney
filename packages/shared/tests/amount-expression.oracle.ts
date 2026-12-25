/**
 * This oracle owns the number an amount field gets from a typed expression: the value
 * `evaluateAmountExpression(text, locale, currency)` returns, or `null` when the text is not a
 * usable amount. It owns `lib/amount-expression/index.ts#evaluateAmountExpression`.
 *
 * ```ts
 * evaluateAmountExpression('12.40+3.15', 'en')        // → 15.55
 * evaluateAmountExpression('-33,35/2', 'pt-PT')       // → -16.68: exact, then rounded once, half away from zero
 * evaluateAmountExpression('100/3', 'en', 'JPY')      // → 33: a yen has no decimals (a dinar has three: 33.333)
 * evaluateAmountExpression('10/3*3', 'en', 'JPY')     // → 10: only the result is rounded, not 10/3
 * evaluateAmountExpression('1 234,56 € + 0,44', 'fr') // → 1235: each operand read with the locale's rules
 * evaluateAmountExpression('1/(0.1+0.2-0.3)', 'en')   // → null: divides by exactly zero
 * evaluateAmountExpression('€-5+1', 'en')             // → null
 * ```
 *
 * Splitting a receipt is the reason the feature exists, and it is where a double gets the
 * cents wrong. `33.35/2` is exactly 16.675. Half away from zero makes that 16.68, and the
 * same split of an expense, `-33.35/2`, must be -16.68: income and expenses round by one
 * rule. `Math.round(v * 100) / 100` gives 16.68 and -16.67, and on `2.01/2` it gives 1
 * because 1.005 is stored a hair below itself.
 *
 * Three parts decide every answer. The exact value is the expression evaluated over
 * fractions, never over floats, so 0.1+0.2-0.3 is zero. The rounding happens once, at the
 * end, half away from zero, to the smallest amount the field's currency has: a cent, a whole
 * yen, a fils. The operand reading gives each number the value the
 * plain-amount reader gives it in that locale.
 *
 * The laws:
 *
 * - Exact value, rounded once. For every expression of numbers, `+ - * /`, parentheses and
 *   unary signs, up to 64 characters after trimming and with no division by zero, and for
 *   every currency, the result is the expression's exact decimal value rounded once, half
 *   away from zero, to the decimals of the field's currency, two when it is unknown, as the
 *   JS number nearest that amount, and never -0. The module says "12.40+3.15" is 15.55.
 *   Decision by nip10 (GitHub nip10), 2026-12-04: amounts are computed exactly, without
 *   floats, and rounded once, half away from zero. Decision by nip10 (GitHub nip10),
 *   2026-12-24: a typed sum rounds once, to the decimals of the field's currency, two when it
 *   is unknown. A caller who breaks this saves a cent off, a different cent for an expense
 *   than for the same income, or a third of a yen that no one can pay.
 * - Operands read like plain amounts. For every locale and every operand written in that
 *   locale's own convention (its decimal separator; spaces, no-break spaces, apostrophes or
 *   its group separator between thousands; a currency symbol or ISO code on either side;
 *   U+2212 as minus), the result equals the result for the same expression in plain digits
 *   in `en`. The module reads "every number … with the locale's decimal separator, the same
 *   rules as `@wondermoney/shared/decimal`".
 * - Refusals. For every text that is blank, longer than 64 characters after trimming, has
 *   unbalanced or empty parentheses, a dangling or doubled `*` or `/`, an operand that is
 *   not a number, or divides by an expression that is exactly zero, the result is `null`:
 *   "a blank field, a letter, an unbalanced parenthesis, a division by zero, or more than
 *   64 characters". A caller who breaks this saves a figure the person never meant.
 * - No throw. For every input value and every locale string, the call returns a number or
 *   `null`, and a value that is not a string gives `null`: `null` is the module's answer for
 *   any text that is not an amount. Decision by nip10 (GitHub nip10), 2026-12-04: a
 *   non-string input, such as a form value that is a number or undefined at runtime, gives
 *   `null`.
 *
 * The model evaluates the generated expression tree over BigInt fractions and rounds the
 * result itself, by its own list of the ISO 4217 currencies that don't have two decimals, so
 * it never reads production or a float. Histories print the tree as text:
 * in plain digits for the first law, in a locale's own style for the second (with groups,
 * currency, no-break spaces and U+2212), damaged in one named way for the third, and as
 * arbitrary strings with lone surrogates and invalid locale tags, and values that are not
 * strings, for the fourth. Constructed
 * histories reach half the smallest amount of a currency with no, two, three and four decimals, on
 * both signs, including division by a negative number, and a hair either side of it, a quotient that
 * only comes out right when it is not rounded on the way, a currency that is missing or unknown, a value
 * a hair from a half cent, a negative value that rounds to zero, exactly 64 characters, trillions,
 * and each refusal. The driver records the return value, whether it is -0, and any thrown error.
 *
 * Limits. A field that holds one plain number keeps it as typed: the plain-amount reader takes
 * it before this function runs, so a yen field still accepts `12.5`. Currency codes are upper
 * case, as the app stores them. Inside an expression, parentheses group: `(12.50)*2` is 25, while a field
 * holding only `(12.50)` is read as -12.50 by the plain-amount reader before this function
 * runs. A currency symbol directly before a sign (`€-5+1`) is refused. Operands are written
 * in the locale's own convention; reading another convention (`1.000` in `en`) and the
 * locales the plain-amount reader refuses belong to the `parseDecimal` oracle. The second
 * law compares two calls, so it judges the reading and leaves the value to the first law.
 */

import fc from 'fast-check';
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';

import { evaluateAmountExpression } from '../lib/amount-expression';

// ---------------------------------------------------------------------------------------
// Expression trees: the histories' grammar.
// ---------------------------------------------------------------------------------------

type Group = 'none' | 'locale' | ' ' | ' ' | ' ' | "'" | '’';
type CurrencyAt = 'none' | 'before' | 'after';
type Sign = '-' | '+' | '−';
type Op = '+' | '-' | '*' | '/';

type Num = {
  kind: 'num';
  int: number;
  frac: string;
  group: Group;
  currencyAt: CurrencyAt;
  currency: string;
  currencySpace: boolean;
};
type Unary = { kind: 'unary'; sign: Sign; arg: Node };
type Bin = { kind: 'bin'; op: Op; spaced: boolean; left: Node; right: Node };
type Paren = { kind: 'paren'; arg: Node };
type Node = Num | Unary | Bin | Paren;

const DIGIT = fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');
const CURRENCIES = ['€', '$', '£', 'EUR', 'USD', 'R$', 'US$', 'CHF'] as const;

const numArb: fc.Arbitrary<Num> = fc.record({
  kind: fc.constant('num' as const),
  int: fc.oneof(
    fc.integer({ min: 0, max: 999 }),
    fc.integer({ min: 0, max: 99_999_999 }),
    fc.integer({ min: 0, max: 9_999_999_999_999 })
  ),
  // Most amounts have up to three decimals; a long tail reaches values a hair from a half cent.
  frac: fc.oneof(
    fc.string({ unit: DIGIT, maxLength: 3 }),
    fc.string({ unit: DIGIT, minLength: 4, maxLength: 18 })
  ),
  group: fc.constantFrom<Group>('none', 'locale', ' ', ' ', ' ', "'", '’'),
  currencyAt: fc.constantFrom<CurrencyAt>('none', 'before', 'after'),
  currency: fc.constantFrom(...CURRENCIES),
  currencySpace: fc.boolean(),
});

const { node: nodeArb } = fc.letrec<{ node: Node; unary: Unary; bin: Bin; paren: Paren }>((tie) => ({
  node: fc.oneof({ maxDepth: 4, depthIdentifier: 'expression' }, numArb, tie('unary'), tie('bin'), tie('paren')),
  unary: fc.record({
    kind: fc.constant('unary' as const),
    sign: fc.constantFrom<Sign>('-', '+', '−'),
    arg: tie('node'),
  }),
  bin: fc.record({
    kind: fc.constant('bin' as const),
    op: fc.constantFrom<Op>('+', '-', '*', '/'),
    spaced: fc.boolean(),
    left: tie('node'),
    right: tie('node'),
  }),
  paren: fc.record({ kind: fc.constant('paren' as const), arg: tie('node') }),
}));

const num = (int: number, frac = ''): Num => ({
  kind: 'num',
  int,
  frac,
  group: 'none',
  currencyAt: 'none',
  currency: '€',
  currencySpace: false,
});
const bin = (op: Op, left: Node, right: Node): Bin => ({ kind: 'bin', op, spaced: false, left, right });
const unary = (sign: Sign, arg: Node): Unary => ({ kind: 'unary', sign, arg });
const paren = (arg: Node): Paren => ({ kind: 'paren', arg });

/** The first number in the tree, so a constructed history varies with its base. */
function firstNum(node: Node): Num {
  return node.kind === 'num' ? node : node.kind === 'bin' ? firstNum(node.left) : firstNum(node.arg);
}

// ---------------------------------------------------------------------------------------
// The model: exact fractions and one rounding, to the currency's smallest amount.
// ---------------------------------------------------------------------------------------

type Ratio = { n: bigint; d: bigint };
const B0 = BigInt(0);
const B1 = BigInt(1);
const B2 = BigInt(2);
const B10 = BigInt(10);

/**
 * ISO 4217's minor units, for the currencies that don't have two. The model's own list: a
 * currency missing from production's is a wrong amount here.
 */
const MINOR_UNITS: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0,
  VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};
type Currency = string | null | undefined;
const TWO_DECIMALS = ['EUR', 'USD', 'HUF', 'COP'] as const;
/** No currency chosen yet, none known, and a code no list has. */
const UNKNOWN: readonly Currency[] = [undefined, null, '', 'NOTACODE'];
const decimalsOf = (currency: Currency) => MINOR_UNITS[currency ?? ''] ?? 2;

const abs = (x: bigint) => (x < B0 ? -x : x);
function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a);
  let y = abs(b);
  while (y !== B0) [x, y] = [y, x % y];
  return x === B0 ? B1 : x;
}
function ratio(n: bigint, d: bigint): Ratio {
  const sign = d < B0 ? -B1 : B1;
  const g = gcd(n, d);
  return { n: (sign * n) / g, d: (sign * d) / g };
}

/** A number's exact value: its digits over a power of ten. Separators and currency carry no value. */
const numValue = (x: Num): Ratio => ratio(BigInt(`${x.int}${x.frac}`), B10 ** BigInt(x.frac.length));

/** The exact value of the tree, or 'divides by zero' when some divisor is exactly zero. */
function exact(node: Node): Ratio | 'divides by zero' {
  switch (node.kind) {
    case 'num':
      return numValue(node);
    case 'paren':
      return exact(node.arg);
    case 'unary': {
      const v = exact(node.arg);
      return v === 'divides by zero' || node.sign === '+' ? v : ratio(-v.n, v.d);
    }
    case 'bin': {
      const a = exact(node.left);
      const b = exact(node.right);
      if (a === 'divides by zero' || b === 'divides by zero') return 'divides by zero';
      if (node.op === '+') return ratio(a.n * b.d + b.n * a.d, a.d * b.d);
      if (node.op === '-') return ratio(a.n * b.d - b.n * a.d, a.d * b.d);
      if (node.op === '*') return ratio(a.n * b.n, a.d * b.d);
      return b.n === B0 ? 'divides by zero' : ratio(a.n * b.d, a.d * b.n);
    }
  }
}

/** The smallest amounts in a value, rounded once, half away from zero (the decision of 2026-12-04). */
function smallest(x: Ratio, decimals: number): bigint {
  const rounded = (abs(x.n) * B10 ** BigInt(decimals) * B2 + x.d) / (B2 * x.d); // floor(|x| * scale + 1/2)
  return x.n < B0 ? -rounded : rounded;
}

/** The JS number nearest a whole number of smallest amounts, and 0 (not -0) for none. */
function smallestToNumber(count: bigint, decimals: number): number {
  if (count === B0) return 0;
  const digits = String(abs(count)).padStart(decimals + 1, '0');
  const at = digits.length - decimals;
  return Number(`${count < B0 ? '-' : ''}${digits.slice(0, at)}.${digits.slice(at)}`);
}

/** Within 10^-12 of half a smallest amount, but not on it: where a double's error decides. */
function nearHalf(x: Ratio, decimals: number): boolean {
  const scaled = abs(x.n) * B10 ** BigInt(decimals); // |x| * scale = scaled / d
  const whole = scaled / x.d;
  const offset = B2 * scaled - (B2 * whole + B1) * x.d; // 2d * (|x| * scale - whole - 1/2)
  return offset !== B0 && abs(offset) * B10 ** BigInt(12) < B2 * x.d;
}
const onHalf = (x: Ratio, decimals: number) => {
  const scaled = abs(x.n) * B10 ** BigInt(decimals);
  return (B2 * scaled) % x.d === B0 && scaled % x.d !== B0;
};

/** The same tree with every division rounded on the way, as a calculator that shows yen would. */
function roundedOnTheWay(node: Node, decimals: number): Ratio | 'divides by zero' {
  if (node.kind === 'num') return numValue(node);
  if (node.kind !== 'bin') {
    const v = roundedOnTheWay(node.arg, decimals);
    return v === 'divides by zero' || node.kind === 'paren' || node.sign === '+' ? v : ratio(-v.n, v.d);
  }
  const a = roundedOnTheWay(node.left, decimals);
  const b = roundedOnTheWay(node.right, decimals);
  if (a === 'divides by zero' || b === 'divides by zero') return 'divides by zero';
  if (node.op === '+') return ratio(a.n * b.d + b.n * a.d, a.d * b.d);
  if (node.op === '-') return ratio(a.n * b.d - b.n * a.d, a.d * b.d);
  if (node.op === '*') return ratio(a.n * b.n, a.d * b.d);
  if (b.n === B0) return 'divides by zero';
  return ratio(smallest(ratio(a.n * b.d, a.d * b.n), decimals), B10 ** BigInt(decimals));
}

// ---------------------------------------------------------------------------------------
// Printing a tree as the text someone types.
// ---------------------------------------------------------------------------------------

type LocaleStyle = { decimal: '.' | ','; group: string };
/** Each locale's decimal and group separators, as CLDR (and so `Intl.NumberFormat`) writes them. */
const LOCALES: Record<string, LocaleStyle> = {
  en: { decimal: '.', group: ',' },
  'pt-PT': { decimal: ',', group: '.' },
  es: { decimal: ',', group: '.' },
  de: { decimal: ',', group: '.' },
  fr: { decimal: ',', group: ' ' },
  'de-CH': { decimal: '.', group: '’' },
};
const LOCALE_KEYS = Object.keys(LOCALES);

const grouped = (int: number, separator: string) =>
  separator === '' ? String(int) : String(int).replace(/\B(?=(\d{3})+(?!\d))/g, separator);

/** Plain digits in `en`: no grouping, no currency, '.' before the decimals. */
const plainNum = (x: Num) => `${x.int}${x.frac ? `.${x.frac}` : ''}`;

/** The locale's own convention: its decimal separator, the chosen grouping and currency. */
const localNum = (locale: string) => (x: Num) => {
  const style = LOCALES[locale]!;
  const separator = x.group === 'none' ? '' : x.group === 'locale' ? style.group : x.group;
  const body = `${grouped(x.int, separator)}${x.frac ? `${style.decimal}${x.frac}` : ''}`;
  const space = x.currencySpace ? ' ' : '';
  if (x.currencyAt === 'before') return `${x.currency}${space}${body}`;
  if (x.currencyAt === 'after') return `${body}${space}${x.currency}`;
  return body;
};

const precedence = (node: Node) =>
  node.kind === 'bin' ? (node.op === '+' || node.op === '-' ? 1 : 2) : 3;

/** Prints the tree with the parentheses its shape needs, so the text means exactly this tree. */
function render(node: Node, number: (x: Num) => string): string {
  switch (node.kind) {
    case 'num':
      return number(node);
    case 'paren':
      return `(${render(node.arg, number)})`;
    case 'unary': {
      const inner = render(node.arg, number);
      return node.arg.kind === 'bin' ? `${node.sign}(${inner})` : `${node.sign}${inner}`;
    }
    case 'bin': {
      const p = precedence(node);
      const left = render(node.left, number);
      const right = render(node.right, number);
      const l = precedence(node.left) < p ? `(${left})` : left;
      const r = precedence(node.right) <= p ? `(${right})` : right;
      return node.spaced ? `${l} ${node.op} ${r}` : `${l}${node.op}${r}`;
    }
  }
}

// ---------------------------------------------------------------------------------------
// Legality for the first two laws: no division by zero, at most 64 characters.
// ---------------------------------------------------------------------------------------

/** Turns each division by an exactly-zero divisor into a multiplication, bottom up. */
function withoutZeroDivisors(node: Node): Node {
  switch (node.kind) {
    case 'num':
      return node;
    case 'paren':
    case 'unary':
      return { ...node, arg: withoutZeroDivisors(node.arg) };
    case 'bin': {
      const left = withoutZeroDivisors(node.left);
      const right = withoutZeroDivisors(node.right);
      const divisor = exact(right);
      const zero = node.op === '/' && divisor !== 'divides by zero' && divisor.n === B0;
      return { ...node, op: zero ? '*' : node.op, left, right };
    }
  }
}

/** Replaces the tree by its first operand until its text fits in 64 characters. */
function fitting(node: Node, number: (x: Num) => string, limit = 64): Node {
  let tree = node;
  while (render(tree, number).length > limit && tree.kind !== 'num') {
    tree = tree.kind === 'bin' ? tree.left : tree.arg;
  }
  return tree;
}

// ---------------------------------------------------------------------------------------
// The driver's record of one call.
// ---------------------------------------------------------------------------------------

type Outcome =
  | { returned: 'null' }
  | { returned: 'number'; value: number; negativeZero: boolean }
  | { returned: string } // any other type
  | { threw: string };

function call(text: string, locale: string, currency?: Currency): Outcome {
  try {
    const result: unknown = evaluateAmountExpression(text, locale, currency);
    if (result === null) return { returned: 'null' };
    if (typeof result === 'number') return { returned: 'number', value: result, negativeZero: Object.is(result, -0) };
    return { returned: typeof result };
  } catch (error) {
    return { threw: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

const seen = (observations: ReadonlyArray<Observation>, checkpoint: string) =>
  observations.find((o) => o.checkpoint === checkpoint)?.value;

const amount = (value: number): Outcome => ({ returned: 'number', value, negativeZero: false });

// ---------------------------------------------------------------------------------------
// Law 1: exact value, rounded once.
// ---------------------------------------------------------------------------------------

const EXACT = 'exact value, rounded once';

type ValueHistory = { tree: Node; currency: Currency; padStart: number; padEnd: number };
type ValuePlan = { tree: Node; currency: Currency; text: string };

const valueHistory: fc.Arbitrary<ValueHistory> = fc.record({
  tree: nodeArb,
  currency: fc.oneof(
    fc.constantFrom<Currency>(...TWO_DECIMALS),
    fc.constantFrom<Currency>(...UNKNOWN),
    fc.constantFrom<Currency>(...Object.keys(MINOR_UNITS))
  ),
  padStart: fc.nat(3),
  padEnd: fc.nat(3),
});

/**
 * A sum of three whole amounts whose text is exactly 64 characters: the base's first number
 * (1-3 characters), then two numbers of 18 zero decimals sized to fill the rest.
 */
function sixtyFour(base: Num): Node {
  const first = num(base.int % 1000);
  const room = 64 - plainNum(first).length - 2; // two '+'
  const sized = (length: number) => num(10 ** (length - 20), '0'.repeat(18)); // int digits + '.' + 18
  return bin('+', bin('+', first, sized(30)), sized(room - 30));
}

/** An odd number of cents halved is exactly half a cent. */
function halfCentDividend(base: Num): Num {
  const oddCents = String((base.int % 50) * 2 + 1).padStart(2, '0');
  return num(base.int % 100_000, oddCents);
}

/** The base's currency where it counts in cents, known or not; else the euro. */
const inCents = (g: ValueHistory): ValueHistory => ({ ...g, currency: decimalsOf(g.currency) === 2 ? g.currency : 'EUR' });

/** The currencies that don't count in cents, by what half of their smallest amount is called here. */
const HALVES = [
  { half: 'half a yen', decimals: 0, currency: 'JPY' },
  { half: 'half a fils', decimals: 3, currency: 'KWD' },
  { half: 'half a ten-thousandth', decimals: 4, currency: 'CLF' },
] as const;

/**
 * A hair under or over half a smallest amount: 100.49999999999999 or 100.50000000000001 in yen.
 * Rounded to any other decimals first, the one under goes up.
 */
function besideHalf(base: Num, decimals: number, side: 'under' | 'over'): Node {
  const kept = decimals === 0 ? '' : String(base.int % 100).padStart(decimals, '0');
  return bin('+', num(base.int % 1000, `${kept}${side === 'over' ? `5${'0'.repeat(12)}1` : `4${'9'.repeat(13)}`}`), num(0));
}

/** An odd number of `decimals`-decimal smallest amounts, which halved is exactly half of one. */
function oddSmallest(base: Num, decimals: number): Num {
  const odd = (base.int % 50) * 2 + 1;
  return decimals === 0 ? num(odd) : num(base.int % 1000, String(odd).padStart(decimals, '0'));
}

oracleProperty<ValueHistory, Outcome, ValuePlan>({
  id: 'amount-expression: exact value, rounded once',
  law: {
    statement:
      'For every expression of numbers, + - * /, parentheses and unary signs, up to 64 characters after trimming and with no division by zero, and for every currency, evaluateAmountExpression returns the exact decimal value rounded once, half away from zero, to the decimals of the field\'s currency, two when it is unknown, as the JS number nearest that amount, and never -0.',
    authority:
      'lib/amount-expression/index.ts module comment ("12.40+3.15" is 15.55; the grammar). Decision by nip10 (GitHub nip10), 2026-12-04: amounts are computed exactly, without floats, and rounded once, half away from zero. Decision by nip10 (GitHub nip10), 2026-12-24: a typed sum rounds once, to the decimals of the field\'s currency, two when it is unknown. ISO 4217 for the decimals of each currency.',
    limits:
      'Operands are plain en digits here; the locale forms are the next law. Currency codes are upper case. A field holding one plain number keeps it as typed and does not ask this function. Parentheses group. Division by an exactly-zero divisor and texts over 64 characters are the refusals law.',
  },
  owns: ['lib/amount-expression/index.ts#evaluateAmountExpression'],
  // Guard the parser's short paths as well as the returned amount.
  work: { ratio: 1 },
  histories: {
    arbitrary: valueHistory,
    runs: 100,
    fixedSeeds: [1, 2, 3],
    states: [
      'half cent, income',
      'half cent, expense',
      'half cent, negative divisor, income',
      'half cent, negative divisor, expense',
      'a hair from a half cent',
      'negative rounds to zero',
      'exactly 64 characters',
      'trillions',
      'exactly zero',
      'a hair under half cent',
      'a hair over half cent',
      ...HALVES.flatMap(({ half }) => [
        `${half}, income`,
        `${half}, expense`,
        `${half}, negative divisor, income`,
        `${half}, negative divisor, expense`,
        `a hair under ${half}`,
        `a hair over ${half}`,
        `negative under ${half} rounds to zero`,
      ]),
      'rounding on the way changes the result',
      'no currency',
      'unknown currency',
      'a fraction of a yen',
    ],
    measured: ['division', 'unary sign', 'parentheses', 'spaced operator', 'surrounding spaces'],
    constructed: [
      {
        name: 'half cent, income',
        enters: ['half cent, income'],
        build: (g): ValueHistory => ({ ...inCents(g), tree: bin('/', halfCentDividend(firstNum(g.tree)), num(2)) }),
      },
      {
        name: 'half cent, expense',
        enters: ['half cent, expense'],
        build: (g): ValueHistory => ({ ...inCents(g), tree: bin('/', unary('-', halfCentDividend(firstNum(g.tree))), num(2)) }),
      },
      {
        name: 'half cent, negative divisor, income',
        enters: ['half cent, negative divisor, income'],
        build: (g): ValueHistory => ({ ...inCents(g), tree: bin('/', unary('-', halfCentDividend(firstNum(g.tree))), unary('-', num(2))) }),
      },
      {
        name: 'half cent, negative divisor, expense',
        enters: ['half cent, negative divisor, expense'],
        build: (g): ValueHistory => ({ ...inCents(g), tree: bin('/', halfCentDividend(firstNum(g.tree)), unary('-', num(2))) }),
      },
      {
        name: 'a hair from a half cent',
        enters: ['a hair from a half cent'],
        // 4.0150000000000001 is above the half cent, 4.0149999999999999 below it.
        build: (g): ValueHistory => {
          const base = firstNum(g.tree);
          const cent = String(base.int % 100).padStart(2, '0');
          const frac = base.int % 2 === 0 ? `${cent}5${'0'.repeat(12)}1` : `${cent}4${'9'.repeat(13)}`;
          return { ...inCents(g), tree: bin('+', num(base.int % 1000, frac), num(0)) };
        },
      },
      {
        name: 'negative rounds to zero',
        enters: ['negative rounds to zero'],
        build: (g): ValueHistory => ({
          ...inCents(g),
          tree: unary('-', num(0, `00${(firstNum(g.tree).int % 4) + 1}`)),
        }),
      },
      {
        name: 'exactly 64 characters',
        enters: ['exactly 64 characters'],
        build: (g): ValueHistory => ({ ...g, tree: sixtyFour(firstNum(g.tree)) }),
      },
      {
        name: 'trillions',
        enters: ['trillions'],
        build: (g): ValueHistory => ({
          ...g,
          tree: bin('*', num(1_000_000 + (firstNum(g.tree).int % 1000), '01'), num(9_999_999, '07')),
        }),
      },
      {
        name: 'exactly zero',
        enters: ['exactly zero'],
        build: (g): ValueHistory => {
          const base = firstNum(g.tree);
          return { ...g, tree: bin('-', num(base.int % 100_000, base.frac.slice(0, 3)), num(base.int % 100_000, base.frac.slice(0, 3))) };
        },
      },
      ...HALVES.flatMap(({ half, decimals, currency }) => [
        {
          name: `${half}, income`,
          enters: [`${half}, income`],
          build: (g: ValueHistory): ValueHistory => ({ ...g, currency, tree: bin('/', oddSmallest(firstNum(g.tree), decimals), num(2)) }),
        },
        {
          name: `${half}, expense`,
          enters: [`${half}, expense`],
          build: (g: ValueHistory): ValueHistory => ({ ...g, currency, tree: bin('/', unary('-', oddSmallest(firstNum(g.tree), decimals)), num(2)) }),
        },
        {
          name: `${half}, negative divisor, income`,
          enters: [`${half}, negative divisor, income`],
          build: (g: ValueHistory): ValueHistory => ({
            ...g,
            currency,
            tree: bin('/', unary('-', oddSmallest(firstNum(g.tree), decimals)), unary('-', num(2))),
          }),
        },
        {
          name: `${half}, negative divisor, expense`,
          enters: [`${half}, negative divisor, expense`],
          build: (g: ValueHistory): ValueHistory => ({ ...g, currency, tree: bin('/', oddSmallest(firstNum(g.tree), decimals), unary('-', num(2))) }),
        },
        {
          name: `negative under ${half} rounds to zero`,
          enters: [`negative under ${half} rounds to zero`],
          build: (g: ValueHistory): ValueHistory => ({
            ...g,
            currency,
            tree: unary('-', num(0, `${'0'.repeat(decimals)}${(firstNum(g.tree).int % 4) + 1}`)),
          }),
        },
      ]),
      ...[{ half: 'half cent', decimals: 2, currency: 'EUR' }, ...HALVES].flatMap(({ half, decimals, currency }) =>
        (['under', 'over'] as const).map((side) => ({
          name: `a hair ${side} ${half}`,
          enters: [`a hair ${side} ${half}`],
          build: (g: ValueHistory): ValueHistory => ({ ...g, currency, tree: besideHalf(firstNum(g.tree), decimals, side) }),
        }))
      ),
      {
        name: 'rounding on the way changes the result',
        enters: ['rounding on the way changes the result'],
        // (3k+1)/3*3 is 3k+1; rounded on the way it is 3k, 3k+0.99 or 3k+0.999.
        build: (g): ValueHistory => ({ ...g, tree: bin('*', bin('/', num((firstNum(g.tree).int % 1000) * 3 + 1), num(3)), num(3)) }),
      },
      {
        name: 'no currency',
        enters: ['no currency'],
        build: (g): ValueHistory => ({ ...g, currency: undefined, tree: bin('/', num((firstNum(g.tree).int % 1000) * 3 + 1), num(3)) }),
      },
      {
        name: 'unknown currency',
        enters: ['unknown currency'],
        build: (g): ValueHistory => ({ ...g, currency: 'NOTACODE', tree: bin('/', num((firstNum(g.tree).int % 1000) * 3 + 1), num(3)) }),
      },
      {
        name: 'a third of a yen',
        enters: ['a fraction of a yen'],
        build: (g): ValueHistory => ({ ...g, currency: 'JPY', tree: bin('/', num((firstNum(g.tree).int % 1000) * 3 + 1), num(3)) }),
      },
    ],
  },
  // Legality: no division by an exactly-zero divisor, and at most 64 characters once trimmed.
  resolve: (h) => {
    const tree = fitting(withoutZeroDivisors(h.tree), plainNum);
    return { tree, currency: h.currency, text: `${' '.repeat(h.padStart)}${render(tree, plainNum)}${' '.repeat(h.padEnd)}` };
  },
  // The exact value of the tree, rounded once; the model never sees the text's floats.
  model: (plan) => {
    const value = exact(plan.tree);
    if (value === 'divides by zero') throw new Error('resolve leaves no division by zero');
    const decimals = decimalsOf(plan.currency);
    return amount(smallestToNumber(smallest(value, decimals), decimals));
  },
  reached: (plan) => {
    const value = exact(plan.tree);
    const states: string[] = [];
    if (value === 'divides by zero') return states;
    const decimals = decimalsOf(plan.currency);
    const half = HALVES.find((h) => h.decimals === decimals)?.half ?? 'half cent';
    if (onHalf(value, decimals)) {
      const direction = value.n > B0 ? 'income' : 'expense';
      states.push(`${half}, ${direction}`);
      if (plan.text.includes('/-')) states.push(`${half}, negative divisor, ${direction}`);
    }
    if (nearHalf(value, decimals)) {
      if (decimals === 2) states.push('a hair from a half cent');
      // Rounded away from the half, the amount grew only when it was over it.
      const grew = smallest(value, decimals) * value.d * (value.n < B0 ? -B1 : B1) > abs(value.n) * B10 ** BigInt(decimals);
      states.push(`a hair ${grew ? 'over' : 'under'} ${half}`);
    }
    const onTheWay = roundedOnTheWay(plan.tree, decimals);
    if (onTheWay === 'divides by zero' || smallest(onTheWay, decimals) !== smallest(value, decimals)) {
      states.push('rounding on the way changes the result');
    }
    if (decimals === 0 && value.n % value.d !== B0) states.push('a fraction of a yen');
    if (plan.currency === undefined || plan.currency === null) states.push('no currency');
    else if (UNKNOWN.includes(plan.currency)) states.push('unknown currency');
    if (value.n < B0 && smallest(value, decimals) === B0) {
      states.push('negative rounds to zero');
      if (decimals !== 2) states.push(`negative under ${half} rounds to zero`);
    }
    if (plan.text.trim().length === 64) states.push('exactly 64 characters');
    if (abs(value.n) >= BigInt(1_000_000_000_000) * value.d) states.push('trillions');
    if (value.n === B0) states.push('exactly zero');
    if (/\//.test(plan.text)) states.push('division');
    if (/(^|[-+*/(]\s*)[-+−]/.test(plan.text.trim())) states.push('unary sign');
    if (plan.text.includes('(')) states.push('parentheses');
    if (/ [-+*/] /.test(plan.text)) states.push('spaced operator');
    if (plan.text !== plan.text.trim()) states.push('surrounding spaces');
    return states;
  },
  driver: (plan, observe) => {
    observe('result', call(plan.text, 'en', plan.currency));
  },
  check: (_plan, observations, expected) =>
    differs('result', EXACT, seen(observations, 'result'), expected) ?? pass,
  calibrations: [
    {
      name: 'a cent too much',
      law: EXACT,
      history: { constructed: 'exactly 64 characters' },
      corrupt: (trace) =>
        trace.map((o) => {
          const v = o.value as Outcome;
          return 'value' in v ? { ...o, value: { ...v, value: v.value + 0.01 } } : o;
        }),
    },
    {
      name: 'minus zero',
      law: EXACT,
      history: { constructed: 'negative rounds to zero' },
      corrupt: (trace) =>
        trace.map((o) => ({ ...o, value: { returned: 'number', value: -0, negativeZero: true } })),
    },
    {
      name: 'cents for a yen amount',
      law: EXACT,
      history: { constructed: 'a third of a yen' },
      corrupt: (trace) =>
        trace.map((o) => {
          const v = o.value as Outcome;
          return 'value' in v ? { ...o, value: { ...v, value: v.value + 0.33 } } : o;
        }),
    },
    {
      name: 'a missing currency has no decimals',
      law: EXACT,
      history: { constructed: 'no currency' },
      corrupt: (trace) =>
        trace.map((o) => {
          const v = o.value as Outcome;
          return 'value' in v ? { ...o, value: { ...v, value: Math.round(v.value) } } : o;
        }),
    },
  ],
});

// ---------------------------------------------------------------------------------------
// Law 2: operands read like plain amounts.
// ---------------------------------------------------------------------------------------

const READING = 'operands read like plain amounts';

type LocaleHistory = { tree: Node; locale: string; padStart: number; padEnd: number };
type LocalePlan = { tree: Node; locale: string; localText: string; plainText: string };

const localeHistory: fc.Arbitrary<LocaleHistory> = fc.record({
  tree: nodeArb,
  locale: fc.constantFrom(...LOCALE_KEYS),
  padStart: fc.nat(3),
  padEnd: fc.nat(3),
});

/** Overrides the first number's style, so a constructed history shows one convention. */
function styled(tree: Node, style: Partial<Num>): Node {
  switch (tree.kind) {
    case 'num':
      return { ...tree, ...style };
    case 'bin':
      return { ...tree, left: styled(tree.left, style) };
    default:
      return { ...tree, arg: styled(tree.arg, style) };
  }
}

oracleProperty<LocaleHistory, null, LocalePlan>({
  id: 'amount-expression: operands read like plain amounts',
  law: {
    statement:
      "For every locale and every operand written in that locale's own convention (its decimal separator; spaces, no-break spaces, apostrophes or its group separator between thousands; a currency symbol or ISO code on either side; U+2212 as minus), evaluateAmountExpression returns the same result as for the same expression in plain digits in en.",
    authority:
      'lib/amount-expression/index.ts module comment: "every number is read with the locale\'s decimal separator, the same rules as @wondermoney/shared/decimal"; lib/decimal/index.ts module comment (spaces and apostrophes only group thousands; a leading sign and a currency symbol or ISO code on either side are accepted). Separators per locale from CLDR.',
    limits:
      "Locales en, pt-PT, es, de, fr and de-CH, each in its own convention. A currency symbol directly before a sign (€-5) is refused, so no operand is written that way. The value itself is the previous law's: this law compares two calls.",
  },
  owns: ['lib/amount-expression/index.ts#evaluateAmountExpression'],
  histories: {
    arbitrary: localeHistory,
    runs: 100,
    fixedSeeds: [1, 2, 3],
    states: ['comma decimal', 'grouped thousands', 'narrow no-break space', 'apostrophe group', 'currency before', 'currency after', 'U+2212 minus'],
    measured: ['en', 'pt-PT', 'es', 'de', 'fr', 'de-CH'],
    constructed: [
      {
        name: 'fr, narrow no-break spaces and a euro after',
        enters: ['comma decimal', 'grouped thousands', 'narrow no-break space', 'currency after', 'U+2212 minus'],
        build: (g): LocaleHistory => ({
          ...g,
          locale: 'fr',
          tree: bin(
            '+',
            unary('−', styled(num(1000 + (firstNum(g.tree).int % 9_000_000), '56'), { group: 'locale', currencyAt: 'after', currency: '€', currencySpace: true })),
            num(firstNum(g.tree).int % 1000, '44')
          ),
        }),
      },
      {
        name: 'de-CH, apostrophes and francs before',
        enters: ['grouped thousands', 'apostrophe group', 'currency before'],
        build: (g): LocaleHistory => ({
          ...g,
          locale: 'de-CH',
          tree: bin(
            '*',
            styled(num(1000 + (firstNum(g.tree).int % 9_000_000), '5'), { group: "'", currencyAt: 'before', currency: 'CHF', currencySpace: true }),
            num(2)
          ),
        }),
      },
    ],
  },
  resolve: (h) => {
    const local = localNum(h.locale);
    const tree = fitting(withoutZeroDivisors(h.tree), local);
    const pad = (text: string) => `${' '.repeat(h.padStart)}${text}${' '.repeat(h.padEnd)}`;
    return { tree, locale: h.locale, localText: pad(render(tree, local)), plainText: pad(render(tree, plainNum)) };
  },
  // A relation between two calls: nothing to predict on its own.
  model: () => null,
  reached: (plan) => {
    const states: string[] = [plan.locale];
    const nums: Num[] = [];
    const walk = (n: Node): void => {
      if (n.kind === 'num') nums.push(n);
      else if (n.kind === 'bin') {
        walk(n.left);
        walk(n.right);
      } else walk(n.arg);
    };
    walk(plan.tree);
    const style = LOCALES[plan.locale]!;
    const separatorOf = (x: Num) => (x.group === 'locale' ? style.group : x.group);
    const groupedNums = nums.filter((x) => x.group !== 'none' && x.int >= 1000);
    if (style.decimal === ',' && nums.some((x) => x.frac !== '')) states.push('comma decimal');
    if (groupedNums.length > 0) states.push('grouped thousands');
    if (groupedNums.some((x) => separatorOf(x) === ' ')) states.push('narrow no-break space');
    if (groupedNums.some((x) => separatorOf(x) === "'" || separatorOf(x) === '’')) states.push('apostrophe group');
    if (nums.some((x) => x.currencyAt === 'before')) states.push('currency before');
    if (nums.some((x) => x.currencyAt === 'after')) states.push('currency after');
    if (plan.localText.includes('−')) states.push('U+2212 minus');
    return states;
  },
  driver: (plan, observe) => {
    observe('plain', call(plan.plainText, 'en'));
    observe('local', call(plan.localText, plan.locale));
  },
  check: (_plan, observations) =>
    differs('local', READING, seen(observations, 'local'), seen(observations, 'plain')) ?? pass,
  calibrations: [
    {
      name: 'the local reading drifts',
      law: READING,
      history: { constructed: 'fr, narrow no-break spaces and a euro after' },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === 'local' ? { ...o, value: { returned: 'null' } } : o)),
    },
  ],
});

// ---------------------------------------------------------------------------------------
// Law 3: refusals.
// ---------------------------------------------------------------------------------------

const REFUSALS = 'refusals';

const FAULTS = [
  'blank',
  'longer than 64',
  'unbalanced parenthesis',
  'empty parentheses',
  'dangling operator',
  'doubled operator',
  'letter',
  'divides by exactly zero',
] as const;
type FaultKind = (typeof FAULTS)[number];

type Fault = {
  kind: FaultKind;
  at: number;
  letter: string;
  op: string;
  pair: string;
  blank: string;
  zero: { a: number; b: number; form: 'sum' | 'product' };
};
type RefusalHistory = { tree: Node; locale: string; fault: Fault };
type RefusalPlan = { kind: FaultKind; variant: string; locale: string; text: string; noisyZero: boolean };

const refusalHistory: fc.Arbitrary<RefusalHistory> = fc.record({
  tree: nodeArb,
  locale: fc.constantFrom('en', 'pt-PT'),
  fault: fc.record({
    kind: fc.constantFrom(...FAULTS),
    at: fc.nat(1000),
    letter: fc.constantFrom('a', 'e', 'k', 'x'),
    op: fc.constantFrom('+', '-', '*', '/', '−'),
    pair: fc.constantFrom('**', '*/', '/*', '//'),
    blank: fc.string({ unit: fc.constantFrom(' ', '\t', '\n', ' ', ' '), maxLength: 6 }),
    zero: fc.record({
      a: fc.integer({ min: 1, max: 99_999 }),
      b: fc.integer({ min: 1, max: 99_999 }),
      form: fc.constantFrom<'sum' | 'product'>('sum', 'product'),
    }),
  }),
});

/**
 * One parenthesis too many, or one turned the wrong way round: `(5)+3` becomes `(5(+3` or
 * `)5)+3`. A text without the parenthesis to turn gets the turned pair around it instead.
 */
function unbalanced(base: string, at: number): { text: string; variant: string } {
  const turn = (from: string, to: string, fallback: string) => {
    const i = base.indexOf(from);
    return i < 0 ? fallback : `${base.slice(0, i)}${to}${base.slice(i + 1)}`;
  };
  switch (at % 6) {
    case 0:
      return { text: `(${base}`, variant: 'extra opening' };
    case 1:
      return { text: `${base})`, variant: 'extra closing' };
    case 2:
      return { text: `)${base}`, variant: 'closing first' };
    case 3:
      return { text: `${base}(`, variant: 'opening last' };
    case 4:
      return { text: turn(')', '(', `(${base}(`), variant: 'closing turned opening' };
    default:
      return { text: turn('(', ')', `)${base})`), variant: 'opening turned closing' };
  }
}

/** An expression that is exactly zero, written in the locale: a+b-(a+b) in cents, or x*y-xy in tenths. */
function zeroText(zero: Fault['zero'], decimal: string): { text: string; float: number } {
  const fixed = (units: number, places: number) => {
    const s = String(units).padStart(places + 1, '0');
    return `${s.slice(0, -places)}${decimal}${s.slice(-places)}`;
  };
  if (zero.form === 'sum') {
    const text = `${fixed(zero.a, 2)}+${fixed(zero.b, 2)}-${fixed(zero.a + zero.b, 2)}`;
    return { text, float: zero.a / 100 + zero.b / 100 - (zero.a + zero.b) / 100 };
  }
  const text = `${fixed(zero.a, 1)}*${fixed(zero.b, 1)}-${fixed(zero.a * zero.b, 2)}`;
  return { text, float: (zero.a / 10) * (zero.b / 10) - (zero.a * zero.b) / 100 };
}

oracleProperty<RefusalHistory, Outcome, RefusalPlan>({
  id: 'amount-expression: refusals',
  law: {
    statement:
      'For every text that is blank, longer than 64 characters after trimming, has unbalanced or empty parentheses, a dangling or doubled * or /, an operand that is not a number, or divides by an expression that is exactly zero, evaluateAmountExpression returns null.',
    authority:
      'lib/amount-expression/index.ts module comment: "null means the text is not a usable amount — a blank field, a letter, an unbalanced parenthesis, a division by zero, or more than 64 characters"; tests/amount-expression.test.ts "rejects division by zero", "rejects unbalanced or empty parentheses", "rejects letters and malformed operators", "limits the input to 64 characters".',
    limits: 'Each text carries one fault, added to a valid expression in en or pt-PT.',
  },
  owns: ['lib/amount-expression/index.ts#evaluateAmountExpression'],
  // A refusal stops at the first fault: the parser does not read on past a failed operand.
  work: { ratio: 1.03 },
  histories: {
    arbitrary: refusalHistory,
    runs: 100,
    fixedSeeds: [1, 2, 3],
    states: [...FAULTS, 'divisor not zero as a float', 'closing turned opening', 'opening turned closing'],
    measured: ['extra opening', 'extra closing', 'closing first', 'opening last'],
    constructed: [
      ...FAULTS.map((kind) => ({
        name: kind,
        enters: [kind],
        build: (g: RefusalHistory): RefusalHistory => ({ ...g, fault: { ...g.fault, kind } }),
      })),
      {
        name: 'divisor not zero as a float',
        enters: ['divides by exactly zero', 'divisor not zero as a float'],
        // 0.1+0.2-0.3 and 1.1*1.1-1.21 are exactly zero and not zero as doubles.
        build: (g: RefusalHistory): RefusalHistory => ({
          ...g,
          fault: {
            ...g.fault,
            kind: 'divides by exactly zero',
            zero: g.fault.at % 2 === 0 ? { a: 10, b: 20, form: 'sum' } : { a: 11, b: 11, form: 'product' },
          },
        }),
      },
      ...(['closing turned opening', 'opening turned closing'] as const).map((variant, k) => ({
        name: variant,
        enters: ['unbalanced parenthesis', variant],
        // (5)+3 becomes (5(+3 or )5)+3: the turned parenthesis sits inside a valid shape.
        build: (g: RefusalHistory): RefusalHistory => ({
          ...g,
          tree: bin('+', paren(num(firstNum(g.tree).int % 1000)), num(3)),
          fault: { ...g.fault, kind: 'unbalanced parenthesis', at: (g.fault.at % 166) * 6 + 4 + k },
        }),
      })),
    ],
  },
  resolve: (h) => {
    const style = LOCALES[h.locale]!;
    const number = (x: Num) => `${x.int}${x.frac ? `${style.decimal}${x.frac}` : ''}`;
    const base = render(fitting(withoutZeroDivisors(h.tree), number), number);
    const f = h.fault;
    const zero = zeroText(f.zero, style.decimal);
    const texts: Record<FaultKind, () => string> = {
      blank: () => f.blank,
      'longer than 64': () => `${base}${'+0'.repeat(Math.max(1, Math.ceil((65 - base.length) / 2)))}`,
      'unbalanced parenthesis': () => unbalanced(base, f.at).text,
      'empty parentheses': () => (f.at % 2 === 0 ? '()' : `${base}${f.op}()`),
      'dangling operator': () => (f.at % 2 === 0 ? `${base}${f.op}` : `${f.at % 4 === 1 ? '*' : '/'}${base}`),
      'doubled operator': () => `${base}${f.pair}${base}`,
      letter: () => {
        const i = f.at % (base.length + 1);
        return `${base.slice(0, i)}${f.letter}${base.slice(i)}`;
      },
      'divides by exactly zero': () => `${base}/(${zero.text})`,
    };
    return {
      kind: f.kind,
      variant: f.kind === 'unbalanced parenthesis' ? unbalanced(base, f.at).variant : f.kind,
      locale: h.locale,
      text: texts[f.kind](),
      noisyZero: f.kind === 'divides by exactly zero' && zero.float !== 0,
    };
  },
  model: () => ({ returned: 'null' }),
  reached: (plan) => [
    plan.kind,
    ...(plan.variant !== plan.kind ? [plan.variant] : []),
    ...(plan.noisyZero ? ['divisor not zero as a float'] : []),
  ],
  driver: (plan, observe) => {
    observe('result', call(plan.text, plan.locale));
  },
  check: (_plan, observations, expected) =>
    differs('result', REFUSALS, seen(observations, 'result'), expected) ?? pass,
  calibrations: [
    {
      name: 'a blank field becomes zero',
      law: REFUSALS,
      history: { constructed: 'blank' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: amount(0) })),
    },
  ],
});

// ---------------------------------------------------------------------------------------
// Law 4: no throw.
// ---------------------------------------------------------------------------------------

const NO_THROW = 'no throw';

type AnyHistory = { text: unknown; locale: string };

const EXPRESSION_UNITS = ['1', '2', '0', '.', ',', '+', '-', '*', '/', '(', ')', ' ', '€', 'E', '−', ' ', "'", '\ud800', '\udc00'];

const anyHistory: fc.Arbitrary<AnyHistory> = fc.record({
  text: fc.oneof(
    fc.string({ unit: 'binary', maxLength: 80 }),
    fc.string({ unit: fc.constantFrom(...EXPRESSION_UNITS), maxLength: 80 }),
    // Not strings: what an untyped caller or a form value can hand over at runtime.
    fc.constantFrom<unknown>(null, undefined, true),
    fc.double(),
    fc.array(fc.string({ maxLength: 4 }), { maxLength: 3 })
  ),
  locale: fc.oneof(fc.constantFrom('en', 'pt-PT', 'fr', 'de-CH', '', 'und', 'xx_!!', '@@'), fc.string({ maxLength: 12 })),
});

const loneSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
function invalidLocale(locale: string): boolean {
  try {
    Intl.getCanonicalLocales(locale);
    return false;
  } catch {
    return true;
  }
}

oracleProperty<AnyHistory, ReadonlyArray<string>>({
  id: 'amount-expression: no throw',
  law: {
    statement:
      'For every input value and every locale string, evaluateAmountExpression returns a number or null and never throws, and a value that is not a string gives null.',
    authority:
      'lib/amount-expression/index.ts module comment: "null means the text is not a usable amount"; evaluateAmountExpression\'s doc: "returns null when the text is not a usable amount", so every text gets an answer. Decision by nip10 (GitHub nip10), 2026-12-04: a non-string input gives null.',
    limits: 'Locales are strings, as the type says. The value of a number result is the first law\'s.',
  },
  owns: ['lib/amount-expression/index.ts#evaluateAmountExpression'],
  histories: {
    arbitrary: anyHistory,
    runs: 200,
    fixedSeeds: [1, 2, 3],
    states: ['lone surrogate', 'invalid locale', 'not a string'],
    measured: ['returned a number'],
    constructed: [
      {
        name: 'lone surrogate',
        enters: ['lone surrogate'],
        build: (g): AnyHistory => ({ ...g, text: '12\ud800+1' }),
      },
      {
        name: 'invalid locale',
        enters: ['invalid locale'],
        build: (g): AnyHistory => ({ ...g, locale: 'xx_!!' }),
      },
      {
        name: 'not a string',
        enters: ['not a string'],
        build: (g): AnyHistory => ({ ...g, text: 12.5 }),
      },
    ],
  },
  // The allowed outcomes: a number or null for a string, null for anything else.
  model: (history) => (typeof history.text === 'string' ? ['number', 'null'] : ['null']),
  reached: (history, trace) => {
    const states: string[] = [];
    if (typeof history.text !== 'string') states.push('not a string');
    else if (loneSurrogate.test(history.text)) states.push('lone surrogate');
    if (invalidLocale(history.locale)) states.push('invalid locale');
    const outcome = seen(trace, 'result') as Outcome | undefined;
    if (outcome && 'returned' in outcome && outcome.returned === 'number') states.push('returned a number');
    return states;
  },
  driver: (history, observe) => {
    // The cast is the point: this is what a caller outside TypeScript's reach can pass.
    observe('result', call(history.text as string, history.locale));
  },
  check: (_history, observations, allowed) => {
    const outcome = seen(observations, 'result') as Outcome;
    if ('returned' in outcome && allowed.includes(outcome.returned)) return pass;
    return violation('result', `expected ${allowed.join(' or ')}, got ${JSON.stringify(outcome)}`, NO_THROW);
  },
  calibrations: [
    {
      name: 'an invalid locale throws',
      law: NO_THROW,
      history: { constructed: 'invalid locale' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { threw: 'RangeError: Incorrect locale information provided' } })),
    },
    {
      name: 'a number is read as an amount',
      law: NO_THROW,
      history: { constructed: 'not a string' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: amount(12.5) })),
    },
  ],
});
