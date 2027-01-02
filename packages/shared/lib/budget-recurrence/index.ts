/**
 * Turning a monthly amount into what a budget category stores, shared by the web and mobile
 * clients so that applying a suggestion saves the same amount on both.
 *
 * A budget category stores an amount per occurrence and how often it occurs; a suggestion is an
 * amount per month.
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/budget-recurrence`).
 */

const MONTHS_IN_YEAR = 12;

/**
 * The amount per occurrence that adds up to the same yearly total as `monthlyAmount` a month,
 * rounded to the currency's own decimals. 105 a month is 1,260 once a year and 90 fourteen times
 * a year. A category that occurs monthly takes the amount as it is.
 */
export function amountPerOccurrence(monthlyAmount: number, occurrencesPerYear: number, currency: string): number {
  if (occurrencesPerYear === MONTHS_IN_YEAR) return monthlyAmount;
  return roundToCurrency((monthlyAmount * MONTHS_IN_YEAR) / occurrencesPerYear, currency);
}

/** `amount` rounded to the decimals `currency` has: cents for EUR, whole yen for JPY. */
export function roundToCurrency(amount: number, currency: string): number {
  const scale = 10 ** currencyDecimals(currency);
  return Math.round(amount * scale) / scale;
}

/**
 * The currencies ISO 4217 doesn't give two decimals. Its own list, not the runtime's `Intl`, which
 * leaves out decimals that are in use (none for HUF, COP or IQD) and differs between browsers.
 */
const DECIMALS_BY_CURRENCY: ReadonlyMap<string, number> = new Map(
  Object.entries({
    0: 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF',
    3: 'BHD IQD JOD KWD LYD OMR TND',
    4: 'CLF UYW',
  }).flatMap(([decimals, codes]) => codes.split(' ').map((code): [string, number] => [code, Number(decimals)])),
);

/** The money columns' scale: amounts are counted in units of 0.0001. */
const UNIT_DECIMALS = 4;

/**
 * How many decimals a currency has: 2 for EUR, 0 for JPY, 3 for KWD. An unknown code counts as 2.
 * The one source of it for amounts the clients round or show.
 */
export function currencyDecimals(currency: string): number {
  return DECIMALS_BY_CURRENCY.get(currency) ?? 2;
}

/**
 * An amount that can be used up (an available balance, a limit), without what is below the smallest
 * amount of `currency`: 3503.1668 EUR is 3503.16. Rounded to the nearest cent it would read as more
 * than there is. Cut from the decimal digits, so no cent is lost to floating point. Not for amounts
 * below zero.
 */
export function roundDownToCurrency(amount: number, currency: string): number {
  const digits = amount.toFixed(UNIT_DECIMALS);
  return Number(digits.slice(0, digits.length - UNIT_DECIMALS + currencyDecimals(currency)));
}

/**
 * An amount that must be reached (what a goal needs), raised to the smallest amount of `currency`:
 * a third of 1000 JPY is 334. Rounded down, putting in what is shown would leave a fraction missing.
 * Not for amounts below zero.
 */
export function roundUpToCurrency(amount: number, currency: string): number {
  const down = roundDownToCurrency(amount, currency);
  return Number(amount.toFixed(UNIT_DECIMALS)) > down ? roundToCurrency(down + smallestAmount(currency), currency) : down;
}

/** The smallest amount of `currency`: a cent for EUR, a yen for JPY. */
export function smallestAmount(currency: string): number {
  return Number(`1e-${currencyDecimals(currency)}`);
}

/** Whether there is something, but too little of `currency` to show or type: 0.0068 EUR. */
export function isBelowSmallestAmount(amount: number, currency: string): boolean {
  return amount > 0 && roundDownToCurrency(amount, currency) === 0;
}

/**
 * What to use of `limit` for a typed amount, or null when the amount has more decimals than `currency`.
 * The limit as it is shown means all of it: 6.00 of 6.0068 EUR takes 6.0068, where the rest would be too
 * small to see or to type. The exact limit is taken too, as it can be less than a cent. An amount above
 * the limit comes back as typed, for the caller to refuse.
 */
export function amountToUse(typed: number, limit: number, currency: string): number | null {
  if (typed === limit || typed === roundDownToCurrency(limit, currency)) return limit;
  return typed === roundDownToCurrency(typed, currency) ? typed : null;
}

/**
 * The fraction digits to format an amount with: the caller's where it asks for some (a whole
 * figure, a unit price), else the currency's own. Both are always given, so `Intl` never decides.
 */
export function currencyFractionDigits(
  currency: string | null | undefined,
  options: { maximumFractionDigits?: number; minimumFractionDigits?: number } = {},
): { maximumFractionDigits: number; minimumFractionDigits: number } {
  const own = currencyDecimals(currency ?? '');
  const maximumFractionDigits = options.maximumFractionDigits ?? Math.max(own, options.minimumFractionDigits ?? 0);
  return { maximumFractionDigits, minimumFractionDigits: options.minimumFractionDigits ?? Math.min(own, maximumFractionDigits) };
}

/** `amount`, or 0 when it is too small to show in the currency's decimals, as 0.1 + 0.2 - 0.3 is. */
export function zeroIfUnshown(amount: number, currency: string): number {
  return roundToCurrency(Math.abs(amount), currency) === 0 ? 0 : amount;
}

/** Whether `spent` passes `planned` by an amount that shows, not by what floating point leaves. */
export function isOverPlan(spent: number, planned: number, currency: string): boolean {
  return zeroIfUnshown(planned - spent, currency) < 0;
}

/** A budget income is kept with its currency's decimals, two at least: a monthly equivalent is a share, not a payment. */
const incomeDecimals = (currency: string) => Math.max(2, currencyDecimals(currency));

/** Half away from zero, on the decimal the number shows: 1.005 is 1.01, not the 1.00 its binary form gives. */
function roundTo(amount: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(Number((amount * scale).toPrecision(15))) / scale;
}

/** A year's rows contain each one-time payment once and each recurring monthly equivalent once. */
export function annualBudgetIncome(incomes: readonly { amount: number; oneTimeMonth?: null | number }[]): number {
  return incomes.reduce((sum, income) => sum + income.amount * (income.oneTimeMonth == null ? MONTHS_IN_YEAR : 1), 0);
}

/** A one-time payment (null) belongs in full to one month. One payment per year (1) is averaged. */
export function monthlyIncomeAmount(payment: number, paymentsPerYear: number | null, currency: string): number {
  return roundTo(paymentsPerYear === null ? payment : (payment * paymentsPerYear) / MONTHS_IN_YEAR, incomeDecimals(currency));
}

/**
 * The payment behind a kept monthly equivalent, to fill an income's editor: 183.33 once a year is
 * 2,200, not the 2,199.96 that multiplying back gives. It is the amount with the fewest decimals
 * that the budget would keep as the same monthly equivalent, so an income entered by its payment is
 * saved unchanged by an editor that changes nothing. Only the monthly equivalent is kept, so cents in
 * a payment made less often than monthly can differ: 1,234.56 once a year reads back as 1,234.60.
 */
export function incomePayment(monthlyAmount: number, paymentsPerYear: number, currency: string): number {
  const payment = (monthlyAmount * MONTHS_IN_YEAR) / paymentsPerYear;
  const decimals = incomeDecimals(currency);
  for (let digits = 0; digits < decimals; digits += 1) {
    const candidate = roundTo(payment, digits);
    if (monthlyIncomeAmount(candidate, paymentsPerYear, currency) === roundTo(monthlyAmount, decimals)) return candidate;
  }
  return roundTo(payment, decimals);
}

/**
 * What a month's income leaves to plan: negative when the plan asks for more than comes in, null
 * without an income to plan from. `incomes` are monthly equivalents, `planned` the month's plan,
 * without what rollover carried in, and `goals` what the budget counts for goals (the API's
 * `goalContributions`). Each kept income can be half a smallest amount off, so a
 * difference that rounding alone explains is 0: a plan that uses every cent is not over.
 */
export function leftToPlan(incomes: readonly { amount: number }[], planned: number, currency: string, goals = 0): number | null {
  const income = incomes.reduce((sum, { amount }) => sum + amount, 0);
  if (income <= 0) return null;
  const left = income - planned - goals;
  const rounding = (incomes.length * 0.5) / 10 ** incomeDecimals(currency);
  return Math.abs(left) <= rounding + 1e-6 ? 0 : zeroIfUnshown(left, currency);
}

/**
 * The fraction digits a price per unit needs, on top of the currency's own: what web and mobile
 * pass to their money formatters for a quote, a holding's price or an average buy price.
 *
 * Two decimals keep fewer than two significant digits of a price under 0.1, and none of one under
 * 0.005: a coin bought at 0.000012 read `€0.00`. Such a price shows up to four significant digits.
 * A larger one is formatted as every amount is, except that it keeps up to two decimals in a
 * currency that has fewer: a share can trade at ¥3,250.5. Only for prices per unit: a total keeps
 * the currency's own decimals. `currency` is null when it is not known.
 */
export function unitPriceDigits(price: number | null | undefined, currency: string | null | undefined): { maximumFractionDigits?: number } {
  if (!price || !Number.isFinite(price)) return {};
  if (Math.abs(price) >= 0.1) return currency && currencyDecimals(currency) < 2 ? { maximumFractionDigits: 2 } : {};
  const exponent = Number(price.toExponential().split('e')[1]);
  // 20 is the most every runtime's `Intl.NumberFormat` takes: newer ones allow 100.
  return { maximumFractionDigits: Math.min(20, 3 - exponent) };
}

/**
 * Share `magnitude` (positive, in units of 0.0001) out by `weights` (positive), in smallest amounts
 * of `decimals` decimals (a cent, a whole yen, a fils). Each share is rounded half up; what that
 * leaves over or takes too much goes one smallest amount at a time to or from the largest weights,
 * the first of equals, and never from a share that has only one while a larger one can give. What is
 * below a smallest amount (a four-decimal total) stays with the largest weight. The shares always
 * add up exactly; one is zero or less only when it rounds to nothing or there isn't a smallest
 * amount for everyone. The API saves group shares by it, and the clients preview them.
 */
export function shareInSmallestAmounts(magnitude: bigint, weights: readonly bigint[], decimals: number): bigint[] {
  const zero = BigInt(0);
  const two = BigInt(2);
  const total = weights.reduce((sum, weight) => sum + weight, zero);
  if (total === zero) return weights.map(() => zero);
  const step = BigInt(10 ** (UNIT_DECIMALS - decimals));
  const shares = weights.map((weight) => ((two * magnitude * weight + total * step) / (two * total * step)) * step);
  // A stable sort, so equal weights keep their order.
  const order = weights.map((_, index) => index).sort((a, b) => (weights[a]! < weights[b]! ? 1 : weights[a]! > weights[b]! ? -1 : 0));
  const largest = order[0]!;
  let left = magnitude - shares.reduce((sum, share) => sum + share, zero);
  shares[largest]! += left % step;
  left -= left % step;
  const change = left < zero ? -step : step;
  while (left !== zero) {
    const before = left;
    for (const index of order) {
      if (left === zero) break;
      if (shares[index]! + change <= zero) continue;
      shares[index]! += change;
      left -= change;
    }
    if (left === before) {
      shares[largest]! += left;
      break;
    }
  }
  return shares;
}

/** One editable leaf, using the month's existing recurrence-normalized plan and net spending. */
interface ReviewLine {
  id: number;
  budgeted: number;
  /** The amount set for this month on top of the plan, negative when it takes out; 0 for none. */
  adjustment: number;
  rolledOver: number;
  rolloverEnabled: boolean;
  rolloverIncomplete?: boolean;
  spent: number;
}

export interface BudgetEditPlan extends ReviewLine {
  totalPlanned: number;
  incomes: readonly { amount: number }[];
  /** What the month counts for goals, which this edit leaves as it is. */
  goals: number;
  currency: string;
  expiresAt: number;
}

/**
 * Replace just this line in the plan. Enabling rollover can start a chain whose carry only the server
 * knows. The month's adjustment, like the carry, changes what is left and never the plan's total.
 */
export function previewBudgetEdit(plan: BudgetEditPlan, monthly: number, rolloverEnabled: boolean, adjustment = plan.adjustment) {
  const total = plan.totalPlanned - plan.budgeted + monthly;
  if (!(monthly > 0) || !Number.isFinite(total)) return null;
  const remaining = rolloverEnabled && !plan.rolloverEnabled
    ? null
    : zeroIfUnshown(monthly + (rolloverEnabled ? plan.rolledOver + adjustment : 0) - plan.spent, plan.currency);
  const left = leftToPlan(plan.incomes, total, plan.currency, plan.goals);
  return { remaining, total, gap: left !== null && Number.isFinite(left) && left < 0 ? -left : null };
}

/** One actual overrun, never a pace projection or a parent subtotal. The ledger covers the same UTC days. */
export function budgetReview<Line extends ReviewLine>(input: {
  budgetId: number;
  year: number;
  month: number;
  period?: { firstDay: string; lastDay: string } | null;
  currency: string;
  complete: boolean;
  accountKeys: number[];
  household?: {
    viewerAppuserKey: number | null;
    members: readonly { appuserKey: number; role: string }[];
  };
  lines: readonly Line[];
}, today = new Date()) {
  const { household, budgetId, period, lines, accountKeys, currency } = input;
  const person = household?.members.find(m => m.appuserKey === household.viewerAppuserKey);
  const owner = household?.members.find(m => m.role === 'owner');
  if (!owner || !person || !['owner', 'admin', 'member', 'viewer'].includes(person.role)) return null;
  if (!input.complete || !period || !currency || !accountKeys.length || !accountKeys.every(id => Number.isSafeInteger(id) && id > 0)) return null;

  const fromDate = `${period.firstDay}T00:00:00.000Z`;
  const toDate = `${period.lastDay}T23:59:59.999Z`;
  const end = new Date(toDate);
  if (!(new Date(fromDate) <= today && today <= end) || end.getUTCFullYear() !== input.year || end.getUTCMonth() + 1 !== input.month) return null;

  let line: Line | undefined;
  let over = 0;
  for (const candidate of lines) {
    const { spent, budgeted, rolledOver, adjustment } = candidate;
    if (candidate.rolloverIncomplete || ![spent, budgeted, rolledOver, adjustment].every(Number.isFinite)) return null;
    const excess = zeroIfUnshown(spent - (budgeted + rolledOver + adjustment), currency);
    if (spent > 0 && excess > over) {
      line = candidate;
      over = excess;
    }
  }
  if (!line) return null;
  return {
    line, over, expiresAt: end.getTime() + 1,
    canEdit: person.role !== 'viewer',
    // One dismissal for the whole budget period, independent of which category is currently over.
    key: `budget-review.${owner.appuserKey}.${person.appuserKey}.${budgetId}.${period.firstDay}`,
    range: { fromDate, toDate, timezone: 'UTC' },
  };
}

/** A month can outlast the maximum timer delay. Recheck before expiring an open review. */
export function onBudgetReviewExpiry(expiresAt: number, close: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) close();
    else timer = setTimeout(check, Math.min(remaining, 2_000_000_000));
  };
  check();
  return () => clearTimeout(timer);
}

/**
 * A typed adjustment as the API stores it, negative to take out, or null for an amount it refuses:
 * below zero, past the largest budget amount, or with more decimals than a budget keeps (the
 * currency's, two at least). 0 is no adjustment.
 */
export function signedAdjustment(amount: number, takeOut: boolean, currency: string): number | null {
  if (!Number.isFinite(amount) || amount < 0 || amount > 999999999) return null;
  if (Number(amount.toFixed(incomeDecimals(currency))) !== amount) return null;
  return takeOut && amount > 0 ? -amount : amount;
}

/** What the person saw when opening the move. Both monthly rows are checked again on save. */
export interface BudgetMoveSnapshot {
  /** The month's adjustment. It counts in what is left, and a move never changes it. */
  adjustment: number;
  categoryKey: number;
  planned: number;
  rolledOver: number;
  spent: number;
}

export interface BudgetMoveLine extends BudgetMoveSnapshot {
  name: string;
}

export interface BudgetMoveRequest {
  amount: number;
  currencyCode: string;
  periodStartDay: number;
  source: BudgetMoveSnapshot;
  target: BudgetMoveSnapshot;
}

const moveBalance = ({ adjustment, planned, rolledOver, spent }: BudgetMoveSnapshot) => Number((planned + rolledOver + adjustment - spent).toFixed(UNIT_DECIMALS));

/** Only pass monthly categories from a complete, editable month. Carry and adjustments affect
 * what is left, but cannot increase the monthly plan that can be moved. */
export function budgetMoveOptions(lines: readonly BudgetMoveLine[], targetKey: number, currency: string) {
  const target = lines.find(line => line.categoryKey === targetKey);
  if (!target || target.spent <= 0 || zeroIfUnshown(moveBalance(target), currency) >= 0) return [];
  const shortfall = roundUpToCurrency(-moveBalance(target), currency);
  return lines.flatMap(source => {
    if (source.categoryKey === targetKey) return [];
    const available = Math.min(source.planned, moveBalance(source), 999999999 - target.planned);
    if (!Number.isFinite(available) || available <= 0) return [];
    const limit = roundDownToCurrency(available, currency);
    return limit > 0 ? [{ source, target, currency, limit, amount: Math.min(shortfall, limit) }] : [];
  });
}

export type BudgetMoveOption = ReturnType<typeof budgetMoveOptions>[number];

export function previewBudgetMove({ source, target, currency, limit }: BudgetMoveOption, amount: number) {
  if (!Number.isFinite(amount) || amount <= 0 || amount > limit || roundDownToCurrency(amount, currency) !== amount) return null;
  const adjust = (value: number, change: number) => Number((value + change).toFixed(UNIT_DECIMALS));
  return {
    sourceLeft: adjust(moveBalance(source), -amount),
    sourcePlan: adjust(source.planned, -amount),
    targetLeft: adjust(moveBalance(target), amount),
    targetPlan: adjust(target.planned, amount),
  };
}

export function budgetMoveRequest(option: BudgetMoveOption, amount: number, periodStartDay: number): BudgetMoveRequest {
  const snapshot = ({ adjustment, categoryKey, planned, rolledOver, spent }: BudgetMoveLine) => ({ adjustment, categoryKey, planned, rolledOver, spent });
  return { amount, currencyCode: option.currency, periodStartDay, source: snapshot(option.source), target: snapshot(option.target) };
}
