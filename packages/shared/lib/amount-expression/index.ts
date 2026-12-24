/**
 * Arithmetic in amount fields: "12.40+3.15" is 15.55, so a shared receipt does
 * not need a trip to the calculator.
 *
 * The grammar is deliberately small — `+ - * /`, parentheses, unary signs and
 * numbers — and every number is read with the locale's decimal separator, the
 * same rules as `@wondermoney/shared/decimal` ("12,40" in pt and es, "12.40" in
 * en; "1.000" is 1000 in pt and 1 in en). A recursive-descent parser walks the
 * tokens; `eval` and `Function` are never used, so the input cannot execute
 * anything.
 *
 * Money is computed exactly: every operand is the exact decimal the parser reads,
 * the arithmetic runs over fractions of BigInts, never floats, and the result is
 * rounded once, at the end, half away from zero, so an expense and the same
 * income round alike ("33.35/2" is 16.68, "-33.35/2" is -16.68). It is rounded to
 * the decimals of the field's currency, two when it is unknown: "100/3" is 33.33
 * in EUR, 33 in JPY and 33.333 in KWD.
 *
 * `null` means the text is not a usable amount — a blank field, a letter, an
 * unbalanced parenthesis, a division by zero (exactly zero: "1/(0.1+0.2-0.3)"
 * too), or more than 64 characters — and the caller shows its invalid-amount
 * message instead of saving another figure.
 *
 * This module depends only on the locale decimal parser and the currency table, so
 * web and mobile can import it directly (`@wondermoney/shared/amount-expression`).
 */

import { currencyDecimals } from '../budget-recurrence';
import { parseDecimal } from '../decimal';

/** The longest expression an amount field accepts, in characters. */
export const MAX_AMOUNT_EXPRESSION_LENGTH = 64;

/**
 * An exact rational number. Operands are decimals, so denominators start as
 * powers of ten. Division can make a denominator negative. The 64-character
 * limit keeps every intermediate small, so the fractions are never reduced.
 */
type Fraction = { n: bigint; d: bigint };

const ZERO = BigInt(0);
const TWO = BigInt(2);
const TEN = BigInt(10);

/** The exact value of a canonical decimal string from the parser ("1234.56"). */
function fromDecimal(text: string): Fraction {
  const [integer, fraction = ''] = text.split('.');
  return { n: BigInt(`${integer}${fraction}`), d: TEN ** BigInt(fraction.length) };
}

type Operator = '+' | '-' | '*' | '/';

type Token =
  | { type: 'operand'; text: string }
  | { type: 'operator'; value: Operator }
  | { type: 'paren'; value: '(' | ')' };

const isOperator = (char: string): char is Operator =>
  char === '+' || char === '-' || char === '*' || char === '/';

/** The minus sign a keyboard may send instead of "-". */
const UNICODE_MINUS = '−';

/**
 * Splits the text into operands, operators and parentheses. A run of other
 * characters is one operand, so a locale group separator inside it ("1 234,56")
 * stays intact; the parser asks the decimal parser whether it is a number.
 */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let operand = '';

  const flush = () => {
    const value = operand.trim();
    operand = '';
    if (value !== '') tokens.push({ type: 'operand', text: value });
  };

  for (const char of text) {
    if (char === '(' || char === ')') {
      flush();
      tokens.push({ type: 'paren', value: char });
    } else if (isOperator(char) || char === UNICODE_MINUS) {
      flush();
      tokens.push({
        type: 'operator',
        value: char === UNICODE_MINUS ? '-' : (char as Operator),
      });
    } else {
      operand += char;
    }
  }
  flush();
  return tokens;
}

/** `a op b`, exactly; null for a division by zero. */
function apply(op: Operator, a: Fraction, b: Fraction): Fraction | null {
  switch (op) {
    case '+':
      return { n: a.n * b.d + b.n * a.d, d: a.d * b.d };
    case '-':
      return { n: a.n * b.d - b.n * a.d, d: a.d * b.d };
    case '*':
      return { n: a.n * b.n, d: a.d * b.d };
    case '/':
      return b.n === ZERO ? null : { n: a.n * b.d, d: a.d * b.n };
  }
}

/**
 * Recursive descent over the tokens:
 *
 *   expression := term (('+' | '-') term)*
 *   term       := unary (('*' | '/') unary)*
 *   unary      := ('+' | '-') unary | primary
 *   primary    := number | '(' expression ')'
 *
 * `null` is a parse error, an operand that is not a number, or a division by
 * zero; the caller does not need to tell them apart.
 */
class Parser {
  private index = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly locale: string
  ) {}

  parse(): Fraction | null {
    const value = this.expression();
    if (value === null || this.index !== this.tokens.length) return null;
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  /** One level of left-associative binary operators over `operand`. */
  private chain(operators: readonly Operator[], operand: () => Fraction | null): Fraction | null {
    let left = operand();
    for (;;) {
      if (left === null) return null;
      const token = this.peek();
      if (!token || token.type !== 'operator' || !operators.includes(token.value)) return left;
      this.index += 1;
      const right = operand();
      left = right === null ? null : apply(token.value, left, right);
    }
  }

  private expression(): Fraction | null {
    return this.chain(['+', '-'], () => this.term());
  }

  private term(): Fraction | null {
    return this.chain(['*', '/'], () => this.unary());
  }

  private unary(): Fraction | null {
    const token = this.peek();
    if (token && token.type === 'operator' && (token.value === '+' || token.value === '-')) {
      this.index += 1;
      const value = this.unary();
      if (value === null) return null;
      return token.value === '-' ? { n: -value.n, d: value.d } : value;
    }
    return this.primary();
  }

  private primary(): Fraction | null {
    const token = this.peek();
    if (!token) return null;
    if (token.type === 'operand') {
      this.index += 1;
      const decimal = parseDecimal(token.text, { locale: this.locale });
      return decimal === null ? null : fromDecimal(decimal);
    }
    if (token.type === 'paren' && token.value === '(') {
      this.index += 1;
      const value = this.expression();
      if (value === null) return null;
      const close = this.peek();
      if (!close || close.type !== 'paren' || close.value !== ')') return null;
      this.index += 1;
      return value;
    }
    return null;
  }
}

/**
 * The value rounded once to `decimals`, half away from zero, as the JS number
 * nearest that amount; zero is `0`, never `-0`.
 */
function roundToDecimals(value: Fraction, decimals: number): number {
  const scaledNumerator = value.n * TEN ** BigInt(decimals);
  const whole = scaledNumerator / value.d;
  const remainder = scaledNumerator % value.d;
  // BigInt division truncates toward zero. Doubling the fraction left over
  // adds one in the value's direction exactly when its magnitude reaches a half.
  const units = whole + (TWO * remainder) / value.d;
  // A BigInt has no -0, so zero reads back as 0.
  return Number(`${units}e-${decimals}`);
}

/**
 * Evaluates an amount expression written in `locale`, or returns `null` when the
 * text is not a usable amount. The result has the decimals of `currency`, the ISO
 * code of the field it was typed in; two when that is not known. A plain number is
 * rounded too: a field that keeps one as typed reads it before asking here.
 */
export function evaluateAmountExpression(
  input: string,
  locale: string,
  currency?: string | null
): number | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (text === '' || text.length > MAX_AMOUNT_EXPRESSION_LENGTH) return null;

  const value = new Parser(tokenize(text), locale).parse();
  return value === null ? null : roundToDecimals(value, currencyDecimals(currency ?? ''));
}
