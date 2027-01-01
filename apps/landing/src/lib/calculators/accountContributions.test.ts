import { describe, expect, it } from "vitest";
import { accountFrom, defaultStartMonth, projectContributions, startMonthOptions, validateContributionSchedule, type ContributionSchedule } from "./accountContributions";
import { ACCOUNT_CAMPAIGNS } from "./data/accountContributionTerms";
import { REMUNERATED_ACCOUNTS, type RemuneratedAccount } from "./data/remuneratedAccounts";

const account = (id: string) => REMUNERATED_ACCOUNTS.find((row) => row.id === id)!;
const schedule: ContributionSchedule = { contribution: 100, everyMonths: 1, timing: "end", months: 12, startMonth: "2027-01" };
const plain: RemuneratedAccount = { ...account("bankinter-conta-online"), minimum: null, maximum: null, tanbMin: 12, tanbMax: 12 };

describe("recurring savings comparison", () => {
  it("counts monthly deposits at the end and at the beginning, without reinvesting interest", () => {
    expect(projectContributions(plain, 1_000, schedule)?.single).toMatchObject({ gross: 186, tax: 52.08, net: 133.92, deposited: 2_200, endingBalance: 2_333.92 });
    expect(projectContributions(plain, 1_000, { ...schedule, timing: "start" })?.single).toMatchObject({ gross: 198, deposited: 2_200, endingBalance: 2_342.56 });
  });
  it("handles quarterly, annual and partial periods with no extra deposit at the endpoint", () => {
    expect(projectContributions(plain, 0, { ...schedule, everyMonths: 3, months: 7 })?.single).toMatchObject({ gross: 5, deposited: 200 });
    expect(projectContributions(plain, 0, { ...schedule, everyMonths: 3, months: 7, timing: "start" })?.single).toMatchObject({ gross: 12, deposited: 300 });
    expect(projectContributions(plain, 0, { ...schedule, everyMonths: 12, months: 24 })?.single).toMatchObject({ gross: 12, deposited: 200 });
    expect(projectContributions(plain, 0, { ...schedule, contribution: 0, months: 1 })?.single).toMatchObject({ gross: 0, deposited: 0, endingBalance: 0 });
  });
  it("recalculates the earning cap every month while keeping the excess in ending savings", () => {
    const capped = { ...plain, maximum: 1_000 };
    expect(projectContributions(capped, 900, { ...schedule, months: 3 })?.single).toMatchObject({ gross: 29, net: 20.88, deposited: 1_200, endingBalance: 1_220.88, capped: true });
  });
  it("uses Bankinter's second year and stops remuneration after the second year", () => {
    const row = account("bankinter-conta-mais-ordenado");
    expect(projectContributions(row, 10_000, { ...schedule, contribution: 0, months: 12 })?.single?.gross).toBe(500);
    expect(projectContributions(row, 10_000, { ...schedule, contribution: 0, months: 13 })?.single?.gross).toBe(516.67);
    expect(projectContributions(row, 10_000, { ...schedule, contribution: 0, months: 36 })?.single).toMatchObject({ gross: 700, net: 504, endingBalance: 10_504, rateChanged: true });
  });
  it("ends Openbank's welcome rate after six months, using the unconditional fallback", () => {
    expect(projectContributions(account("openbank-conta-poupanca-boas-vindas"), 10_000, { ...schedule, contribution: 0 })?.single).toMatchObject({ gross: 175, net: 126, rateChanged: true });
  });
  it("does not restart Advanzia's promotion when another contribution arrives", () => {
    expect(projectContributions(account("advanzia-deposit-account"), 5_000, { ...schedule, startMonth: "2026-12", months: 4 })?.single).toMatchObject({ gross: 52.53, rateChanged: true });
  });
  it("does not extend the December Advanzia campaign to a future opening", () => {
    const projection = projectContributions(account("advanzia-deposit-account"), 5_000, { ...schedule, contribution: 0 });
    expect(projection?.single).toMatchObject({ ratePct: 1.5, gross: 75 });
    expect(projection?.account).toMatchObject({ tanbMin: 1.5, tanbMax: 1.5 });
  });
  it("drops the campaign's rate, term and note once it is over, and only then", () => {
    const row = account("advanzia-deposit-account");
    expect(accountFrom(row, "2026-12")).toBe(row);
    expect(accountFrom(row, "2027-01")).toMatchObject({ tanbMin: 1.5, tanbMax: 1.5, termMonths: null });
    for (const [id, { note }] of Object.entries(ACCOUNT_CAMPAIGNS)) {
      expect(account(id).notes).toContain(note);
      expect(accountFrom(account(id), "2099-01").notes).not.toContain(note);
    }
  });
  it("offers every month from the first to a year after the current one", () => {
    expect(startMonthOptions("2026-12")).toHaveLength(13);
    const options = startMonthOptions("2027-02");
    expect([options[0], options[1], options.at(-1)]).toEqual(["2026-12", "2027-01", "2028-02"]);
    expect(options).toContain(defaultStartMonth("2027-02"));
    expect(defaultStartMonth("2026-10")).toBe("2026-12");
  });
  it("starts Advanzia's promotion on the first qualifying deposit, only within the campaign", () => {
    expect(projectContributions(account("advanzia-deposit-account"), 4_900, { ...schedule, startMonth: "2026-12", months: 5 })?.single?.gross).toBe(52.53);
    // A first quarterly deposit at the end of February misses the December campaign.
    expect(projectContributions(account("advanzia-deposit-account"), 0, { ...schedule, startMonth: "2026-12", contribution: 5_000, everyMonths: 3, months: 4 })?.single?.gross).toBe(6.25);
  });
  it("recalculates balance tiers and minimum eligibility as contributions arrive", () => {
    expect(projectContributions(account("fcm-bank-top-saver-pro"), 9_000, { ...schedule, contribution: 2_000, months: 2 })?.single?.gross).toBe(44.33);
    expect(projectContributions(account("advanzia-deposit-account"), 4_900, { ...schedule, startMonth: "2026-12", months: 2 })?.single).toMatchObject({ gross: 15, belowMinimum: true });
  });
  it("resets bunq's threshold on January and July, from the highest prior balance", () => {
    expect(projectContributions(account("bunq-savings-account"), 20_000, { ...schedule, startMonth: "2026-12", months: 2, contribution: 1_000 })?.single).toMatchObject({ gross: 79.09, rateChanged: true });
  });
  it("rejects MeMax schedules beyond the monthly deposit limit, including the opening month", () => {
    const row = account("medirect-memax-savings");
    expect(projectContributions(row, 4_001, schedule)?.unavailable).toBe("depositLimit");
    expect(projectContributions(row, 4_000, { ...schedule, timing: "start" })?.unavailable).toBe("depositLimit");
    expect(projectContributions(row, 4_000, { ...schedule, contribution: 4_001 })?.unavailable).toBe("depositLimit");
    expect(projectContributions(row, 4_000, { ...schedule, contribution: 0 })?.single?.deposited).toBe(4_000);
  });
  it("keeps every priced plan, scales fees to the selected period, and reconciles cents", () => {
    const result = projectContributions(account("revolut-poupanca-acesso-imediato"), 1_000.01, { ...schedule, contribution: 0.01, months: 3 });
    expect(result?.plans).toHaveLength(5);
    expect(result?.plans.at(-1)?.result.fees).toBe(150);
    for (const { result: plan } of result!.plans) {
      expect(Math.round(plan.endingBalance * 100)).toBe(Math.round(plan.deposited * 100) + Math.round(plan.net * 100));
      expect(Math.round(plan.net * 100)).toBe(Math.round(plan.gross * 100) - Math.round(plan.tax * 100) - Math.round(plan.fees * 100));
    }
  });
  it.each([NaN, Infinity, -1, 10_000_001])("rejects invalid contributions %s", (contribution) => {
    expect(validateContributionSchedule({ ...schedule, contribution })).not.toBeNull();
    expect(projectContributions(plain, 100, { ...schedule, contribution })).toBeNull();
  });
  it.each([0, 1.5, 121, NaN])("rejects invalid periods %s", (months) => {
    expect(validateContributionSchedule({ ...schedule, months })).toBe("period");
  });
  it("rejects invalid schedule choices, dates, and opening balances", () => {
    expect(validateContributionSchedule({ ...schedule, startMonth: "2026-13" })).toBe("startMonth");
    expect(validateContributionSchedule({ ...schedule, everyMonths: 2 as 1 })).toBe("schedule");
    expect(projectContributions(plain, Infinity, schedule)).toBeNull();
  });
});
