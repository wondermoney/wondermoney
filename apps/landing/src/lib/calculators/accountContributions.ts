import { BANK_INTEREST_MAX_AMOUNT, BANK_INTEREST_TAX_RATE, isRateRange, parseFlatMonthlyFee, parseRatePlans, parseRateTiers, type NetInterest, type RatePlan } from "./bankAccounts";
import type { RemuneratedAccount } from "./data/remuneratedAccounts";
import { ACCOUNT_CAMPAIGNS, ACCOUNT_RATE_PHASES, BUNQ_SAVINGS_RATES, MEMAX_MONTHLY_DEPOSIT_LIMIT } from "./data/accountContributionTerms";

export interface ContributionSchedule {
  contribution: number;
  everyMonths: 1 | 3 | 12;
  timing: "start" | "end";
  months: number;
  /** Opening month. Calendar resets (bunq) use this month; account age starts at zero. */
  startMonth: string;
}
/** The month the accounts' terms were first read: no scenario opens before it. */
export const FIRST_START_MONTH = "2026-12";
/** Without the opening month, which is the current one (`defaultStartMonth`). */
export const DEFAULT_CONTRIBUTION_SCHEDULE: Omit<ContributionSchedule, "startMonth"> = { contribution: 0, everyMonths: 1, timing: "end", months: 12 };

/** The opening month to start from when it is `month` ("YYYY-MM"); a clock set too early gets the first one. */
export const defaultStartMonth = (month: string) => (month > FIRST_START_MONTH ? month : FIRST_START_MONTH);

/** The opening months on offer: from the first one to a year after the month to start from. */
export function startMonthOptions(month: string): string[] {
  const [firstYear, firstMonth] = FIRST_START_MONTH.split("-").map(Number);
  const [year, monthOfYear] = defaultStartMonth(month).split("-").map(Number);
  const count = (year - firstYear) * 12 + monthOfYear - firstMonth + 13;
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(firstYear, firstMonth - 1 + index)).toISOString().slice(0, 7));
}

/** The account as it is for someone who opens it in `startMonth`: without a campaign that is over by then. */
export function accountFrom(account: RemuneratedAccount, startMonth: string): RemuneratedAccount {
  const campaign = ACCOUNT_CAMPAIGNS[account.id];
  if (!campaign || startMonth <= campaign.lastMonth) return account;
  return { ...account, tanbMin: campaign.ratePct, tanbMax: campaign.ratePct, termMonths: null, notes: account.notes.filter((note) => note !== campaign.note) };
}

export function validateContributionSchedule(schedule: ContributionSchedule) {
  if (!Number.isFinite(schedule.contribution) || schedule.contribution < 0 || schedule.contribution > BANK_INTEREST_MAX_AMOUNT) return "contribution";
  if (!Number.isInteger(schedule.months) || schedule.months < 1 || schedule.months > 120) return "period";
  if (![1, 3, 12].includes(schedule.everyMonths) || !["start", "end"].includes(schedule.timing)) return "schedule";
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(schedule.startMonth) || schedule.startMonth < FIRST_START_MONTH) return "startMonth";
  return null;
}

export interface ContributionResult extends NetInterest {
  deposited: number;
  /** Total savings including interest held aside and excess above earning caps. */
  endingBalance: number;
  rateChanged: boolean;
}
export interface ContributionProjection {
  account: RemuneratedAccount;
  single: ContributionResult | null;
  plans: { plan: RatePlan; result: ContributionResult }[];
  netLow: number | null;
  netHigh: number | null;
  unavailable?: "depositLimit";
}

const cents = (euros: number) => Math.round((euros + Number.EPSILON) * 100);

/** Equal-month simple-interest scenario: interest and fees are held outside the earning balance.
 * Principal/deposits, fees and final settlement use integer cents. Fractional interest cents are
 * accumulated and rounded once at settlement, then tax is rounded, so the displayed totals reconcile.
 * This estimates accrued interest, not a bank's daily ledger or its actual payout dates.
 */
function simulate(account: RemuneratedAccount, amount: number, schedule: ContributionSchedule, plan?: RatePlan): ContributionResult | null {
  let balance = cents(amount);
  const contribution = cents(schedule.contribution);
  const cap = account.maximum !== null && !account.maximumSeeNotes ? cents(account.maximum) : Infinity;
  const tiers = parseRateTiers(account.notes);
  const campaign = ACCOUNT_CAMPAIGNS[account.id];
  const phases = campaign && schedule.startMonth > campaign.lastMonth
    ? [{ fromMonth: 0, ratePct: campaign.ratePct }]
    : ACCOUNT_RATE_PHASES[account.id];
  const firstRate = plan?.ratePct ?? phases?.[0].ratePct ?? account.tanbMax;
  const monthlyFee = cents(plan?.monthlyFee ?? parseFlatMonthlyFee(account.notes) ?? 0);
  // Integer basis points keep even half-cent settlements reproducible.
  let grossNumerator = 0;
  let fees = 0;
  let capped = false;
  let belowMinimum = false;
  let rateChanged = false;
  let earningAmount = 0;
  let threshold = 0;
  let highest = balance;
  const openingCalendarMonth = Number(schedule.startMonth.slice(5)) - 1;
  const isAdvanzia = account.id === "advanzia-deposit-account";
  const openingMonthNumber = Number(schedule.startMonth.slice(0, 4)) * 12 + openingCalendarMonth;
  const qualifyingAdvanziaDeposit = (month: number) => isAdvanzia && balance >= cents(account.minimum ?? 0)
    && openingMonthNumber + month <= 2026 * 12 + 11;
  let promotionStarts: number | null = qualifyingAdvanziaDeposit(0) ? 0 : null;

  for (let month = 0; month < schedule.months; month++) {
    if (account.id === "bunq-savings-account" && month > 0 && (openingCalendarMonth + month) % 6 === 0) {
      threshold = highest;
      rateChanged = true;
    }
    const depositDue = schedule.timing === "start" ? month % schedule.everyMonths === 0 : (month + 1) % schedule.everyMonths === 0;
    // MeMax rejects the entire deposit above its limits; do not invent partial acceptance.
    if (account.id === "medirect-memax-savings" && (
      (month === 0 ? cents(amount) : 0) + (depositDue ? contribution : 0) > cents(MEMAX_MONTHLY_DEPOSIT_LIMIT)
      || balance + (depositDue ? contribution : 0) > cap
    )) return null;
    if (depositDue && schedule.timing === "start") balance += contribution;
    highest = Math.max(highest, balance);
    if (promotionStarts === null && qualifyingAdvanziaDeposit(month)) promotionStarts = month;
    const rate = isAdvanzia
      ? promotionStarts !== null && month - promotionStarts < 3 ? 3.6 : 1.5
      : plan?.ratePct ?? phases?.findLast((phase) => phase.fromMonth <= month)?.ratePct ?? account.tanbMax;
    if (rate !== firstRate) rateChanged = true;
    const below = account.minimum !== null && !account.minimumSeeNotes && balance < cents(account.minimum) && balance > 0;
    belowMinimum ||= below;
    capped ||= balance > cap;
    earningAmount = below ? 0 : Math.min(balance, cap);
    let annualGrossNumerator = 0;
    if (!below && account.id === "bunq-savings-account") {
      const base = Math.min(earningAmount, threshold);
      annualGrossNumerator = Math.min(base, cents(BUNQ_SAVINGS_RATES.startingCap)) * Math.round(BUNQ_SAVINGS_RATES.starting * 100)
        + Math.max(0, base - cents(BUNQ_SAVINGS_RATES.startingCap)) * Math.round(BUNQ_SAVINGS_RATES.base * 100)
        + Math.max(0, earningAmount - threshold) * Math.round(BUNQ_SAVINGS_RATES.bonus * 100);
    } else if (!below && tiers.length && !plan) {
      const bands = [{ from: 0, to: tiers[0].from, ratePct: rate }, ...tiers];
      for (const band of bands) annualGrossNumerator += Math.max(0, Math.min(balance, band.to === null ? Infinity : cents(band.to)) - cents(band.from)) * Math.round(band.ratePct * 100);
    } else if (!below) annualGrossNumerator = earningAmount * Math.round(rate * 100);
    grossNumerator += annualGrossNumerator;
    // The fee scenario uses the regular monthly price; temporary fee discounts are excluded.
    fees += monthlyFee;
    if (depositDue && schedule.timing === "end") balance += contribution;
    // An end-of-month deposit starts earning in the next modelled month, but its
    // eligibility is assessed on the day it was deposited, before a campaign ends.
    if (promotionStarts === null && qualifyingAdvanziaDeposit(month)) promotionStarts = month + 1;
    highest = Math.max(highest, balance);
  }
  const gross = Math.round(grossNumerator / 120_000);
  const tax = Math.round(gross * BANK_INTEREST_TAX_RATE / 100);
  const net = gross - tax - fees;
  return { earningAmount: earningAmount / 100, gross: gross / 100, tax: tax / 100, fees: fees / 100, net: net / 100, ratePct: firstRate, capped, belowMinimum, deposited: balance / 100, endingBalance: (balance + net) / 100, rateChanged };
}

export function projectContributions(listed: RemuneratedAccount, amount: number, schedule: ContributionSchedule): ContributionProjection | null {
  if (!Number.isFinite(amount) || amount < 0 || amount > BANK_INTEREST_MAX_AMOUNT || validateContributionSchedule(schedule)) return null;
  const account = accountFrom(listed, schedule.startMonth);
  if (isRateRange(account)) {
    const plans = parseRatePlans(account.notes).map((plan) => ({ plan, result: simulate(account, amount, schedule, plan)! }));
    const nets = plans.map(({ result }) => result.net);
    return { account, single: null, plans, netLow: nets.length ? Math.min(...nets) : null, netHigh: nets.length ? Math.max(...nets) : null };
  }
  const single = simulate(account, amount, schedule);
  // Show and sort by the same opening rate used by the projection, including the
  // supplemental Advanzia review and the end of its calendar-dated campaign.
  const projectedAccount = single ? { ...account, tanbMin: single.ratePct, tanbMax: single.ratePct } : account;
  return { account: projectedAccount, single, plans: [], netLow: single?.net ?? null, netHigh: single?.net ?? null, ...(!single ? { unavailable: "depositLimit" as const } : {}) };
}
