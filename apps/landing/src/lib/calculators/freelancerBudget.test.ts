import { describe, expect, it } from "vitest";
import { contributionsAboveFloorCents } from "./categoryBRegime";
import {
  computeFreelancerBudget,
  defaultWithholding,
  FREELANCER_BUDGET_EXAMPLE,
  FREELANCER_BUDGET_YEARS,
  freelancerYearSources,
  spreadQuarterly,
  type FreelancerBudgetParams,
} from "./freelancerBudget";
import { computeHouseholdBudget } from "./householdBudget";
import { annualBracketTaxCents } from "./payroll";
import { computeRecibosVerdes, RECIBOS_VERDES_EXAMPLE } from "./recibosVerdes";

/** The example in 2026, worked out by hand, with clients that withhold nothing (abroad, private individuals, or no organised accounts). */
const budget = (patch: Partial<FreelancerBudgetParams> = {}) =>
  computeFreelancerBudget({ ...FREELANCER_BUDGET_EXAMPLE, year: 2026, withholding: "none", ...patch });

describe("freelancer variable-income budget", () => {
  it("reproduces the €6,000-a-quarter example: €299.60 a month of Social Security and a €510.94 set-aside", () => {
    const result = budget();
    // The ISS example the Recibos Verdes tool reproduces (#907): €6,000 of services, €299.60 a month.
    const quarter = computeRecibosVerdes({ ...RECIBOS_VERDES_EXAMPLE, year: 2026 });
    expect(quarter.ok && quarter.result.monthlyCents).toBe(29960);
    expect(result.months.map((row) => row.socialSecurity)).toEqual(Array(12).fill(299.6));
    expect(result).toMatchObject({
      receipts: 24000,
      grossTaxable: 18000,
      contributionsDeduction: 1195.2,
      taxableIncome: 16804.8,
      socialSecurity: 3595.2,
      irs: 2536.05,
      withholding: "none",
      withheld: 0,
      irsReserve: 2536.05,
      settlement: -2536.05,
      setAside: 510.94,
      expenses: 16800,
      balance: 1068.75,
      openingBuffer: 910.94,
    });
    // 16,804.80 taxable: 8,342 × 12.2% + 4,245 × 15.2% + 4,217.80 × 20.7% = 2,536.0486.
    expect(annualBracketTaxCents(1_680_480)).toBe(253605);
  });

  it("deducts the contributions above 10% of the receipts (CIRS art. 31(2)) through the Category B engine", () => {
    // €3,595.20 of contributions less 10% of €24,000 = €1,195.20 off the €18,000.
    expect(contributionsAboveFloorCents(2_400_000, 1_800_000, 359_520)).toBe(119_520);
    // Without the deduction the reserve would be €2,788.15: n.º 2 saves €252.10.
    expect(annualBracketTaxCents(1_800_000)).toBe(278815);
    expect(budget().irs).toBe(2536.05);
    // Contributions below the floor deduct nothing; the deduction never passes the net income.
    expect(contributionsAboveFloorCents(2_400_000, 1_800_000, 200_000)).toBe(0);
    expect(contributionsAboveFloorCents(100_000, 3_500, 24_000)).toBe(3_500);
    // Contributions run at 21.4% × 70% ≈ 15% of receipts, so only the 12 × IAS cap brings them
    // under the floor: €1,379.35 a month (€16,552.20) is less than 10% of €240,000.
    const capped = budget({ receipts: Array(12).fill(20_000), previousQuarter: 60_000 });
    expect(capped.socialSecurity).toBe(16552.2);
    expect(capped.contributionsDeduction).toBe(0);
  });

  it("nets 23% withholding off the reserve and shows the refund (CIRS art. 101(1)(b))", () => {
    const result = budget({ withholding: "full" });
    expect(result).toMatchObject({
      irs: 2536.05,
      withheld: 5520,
      irsReserve: 0,
      settlement: 2983.95,
      setAside: 299.6,
      balance: -1915.2,
      openingBuffer: 2525.6,
    });
    // Withholding is cash that never arrives: €230, €460 and €690 a quarter, each month.
    expect(result.months.slice(0, 3).map((row) => [row.withheld, row.irsReserve, row.irs])).toEqual([[230, 0, 230], [460, 0, 460], [690, 0, 690]]);
    // January: 1,000 − 230 − 299.60 − 1,400; the quarter: 6,000 − 1,380 − 898.80 − 4,200 = −478.80.
    expect(result.months[0].balance).toBe(-929.6);
    expect(result.months[2].cumulative).toBe(-478.8);
    expect(result.months[10].cumulative).toBe(-2525.6);
  });

  it("reserves only what 11.5% withholding leaves, and nothing once it covers the estimate", () => {
    // Other services, no withholding: 8,400 − 1,195.20 = 7,204.80 taxable, €878.99 of IRS.
    expect(budget({ activity: "other" })).toMatchObject({ taxableIncome: 7204.8, irs: 878.99, irsReserve: 878.99 });
    // 11.5% of €24,000 = €2,760 covers it: a €1,881.01 refund.
    expect(budget({ activity: "other", withholding: "reduced" })).toMatchObject({ withheld: 2760, irsReserve: 0, settlement: 1881.01 });
    // 11.5% on a listed profession: €2,760 − €2,536.05 = a €223.95 refund.
    expect(budget({ withholding: "reduced" }).settlement).toBe(223.95);
    // A larger year: 11.5% of €48,000 is €5,520, less than the estimate, so the rest is reserved.
    const doubled = budget({ receipts: FREELANCER_BUDGET_EXAMPLE.receipts.map((value) => value * 2), withholding: "reduced" });
    expect(doubled.withheld).toBe(5520);
    expect(doubled.irsReserve).toBe(Math.round((doubled.irs - 5520) * 100) / 100);
    expect(doubled.settlement).toBe(-doubled.irsReserve);
    expect(doubled.irsReserve).toBeGreaterThan(0);
    expect(Math.round(doubled.months.reduce((sum, row) => sum + row.irsReserve, 0) * 100)).toBe(Math.round(doubled.irsReserve * 100));
    expect(doubled.setAside).toBe(Math.round((doubled.socialSecurity * 100 + doubled.irsReserve * 100) / 12) / 100);
  });

  it("assumes the activity's withholding rate from €15,000 a year and none below (CIRS art. 101-B)", () => {
    expect(defaultWithholding(1_499_999, "listed")).toBe("none");
    expect(defaultWithholding(1_500_000, "listed")).toBe("full");
    expect(defaultWithholding(1_500_000, "other")).toBe("reduced");
    const example = computeFreelancerBudget({ ...FREELANCER_BUDGET_EXAMPLE, year: 2026 });
    expect(example.withholding).toBe("full");
    expect(example).toMatchObject(budget({ withholding: "full" }));
    expect(computeFreelancerBudget({ ...FREELANCER_BUDGET_EXAMPLE, activity: "other" }).withholding).toBe("reduced");
    const small = computeFreelancerBudget({ ...FREELANCER_BUDGET_EXAMPLE, receipts: Array(12).fill(1000) });
    expect(small).toMatchObject({ withholding: "none", withheld: 0 });
    // A choice made stands whatever the receipts.
    expect(computeFreelancerBudget({ ...FREELANCER_BUDGET_EXAMPLE, receipts: Array(12).fill(1000), withholding: "full" }).withheld).toBe(2760);
  });

  it("spreads the IRS reserve within a cent of a twelfth and reconciles every month", () => {
    const result = budget();
    expect(result.months.map((row) => row.irs)).toEqual([
      211.34, 211.34, 211.33, 211.34, 211.34, 211.34, 211.33, 211.34, 211.34, 211.34, 211.33, 211.34,
    ]);
    expect(Math.round(result.months.reduce((sum, row) => sum + row.irs, 0) * 100)).toBe(253605);
    expect(result.months.map((row) => row.cumulative)).toEqual([
      -910.94, -821.88, 267.19, -643.75, -554.69, 534.37, -376.56, -287.5, 801.56, -109.38, -20.31, 1068.75,
    ]);
    for (const withholding of ["none", "full", "reduced"] as const) {
      for (const row of budget({ withholding }).months) {
        const monthly = computeHouseholdBudget(row.budget);
        expect(monthly.totalIncome).toBe(row.receipts);
        expect(monthly.totalExpenses).toBe(Math.round((row.expenses + row.socialSecurity + row.irs) * 100) / 100);
        expect(monthly.balance).toBe(row.balance);
        expect(row.budget.expenses.some((expense) => expense.id === "irsWithheld")).toBe(row.withheld > 0);
      }
    }
  });

  it("charges each quarter's contributions on the quarter before, starting from October–December", () => {
    const receipts = [0, 0, 0, 3000, 3000, 3000, 0, 0, 0, 0, 0, 0];
    const result = budget({ receipts, previousQuarter: 0 });
    // Jan–Mar rest on an empty Oct–Dec (the €20 minimum), Apr–Jun on an empty Jan–Mar,
    // Jul–Sep on the €9,000 of Apr–Jun (70% / 3 × 21.4% = €449.40), Oct–Dec on an empty Jul–Sep.
    expect(result.months.map((row) => row.socialSecurity)).toEqual([
      20, 20, 20, 20, 20, 20, 449.4, 449.4, 449.4, 20, 20, 20,
    ]);
    expect(budget({ previousQuarter: 9000 }).months.slice(0, 3).map((row) => row.socialSecurity)).toEqual([449.4, 449.4, 449.4]);
  });

  it("caps the contribution at 12 × IAS on a large quarter", () => {
    const result = budget({ receipts: [60000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], previousQuarter: 0 });
    expect(result.months[3].socialSecurity).toBe(1379.35);
  });

  it("owes no Social Security in an exempt first year, so nothing comes off under art. 31(2)", () => {
    const result = budget({ exempt: true });
    expect(result.months.every((row) => row.socialSecurity === 0)).toBe(true);
    expect(result).toMatchObject({
      socialSecurity: 0, contributionsDeduction: 0, irs: 2788.15, setAside: 232.35, balance: 4411.85, openingBuffer: 632.35,
    });
  });

  it("uses the 0.35 coefficient for services outside the art. 151 table", () => {
    const result = budget({ activity: "other" });
    expect(result).toMatchObject({ grossTaxable: 8400, taxableIncome: 7204.8, irs: 878.99 });
    expect(result.setAside).toBe(Math.round((359520 + 87899) / 12) / 100);
  });

  it("prefills twelve months from one quarterly figure, keeping each quarter whole", () => {
    expect(spreadQuarterly(6000)).toEqual(Array(12).fill(2000));
    expect(spreadQuarterly(1000)).toEqual([333.33, 333.33, 333.34, 333.33, 333.33, 333.34, 333.33, 333.33, 333.34, 333.33, 333.33, 333.34]);
    const even = budget({ receipts: spreadQuarterly(6000) });
    expect(even).toMatchObject({ socialSecurity: 3595.2, irs: 2536.05, setAside: 510.94, openingBuffer: 0 });
    expect(spreadQuarterly(NaN)).toEqual(Array(12).fill(0));
  });

  it("normalizes empty, negative and missing months without NaN totals", () => {
    const result = budget({ receipts: [NaN, -5, Infinity], expenses: NaN, previousQuarter: -1, exempt: true, withholding: undefined });
    expect(result).toMatchObject({ receipts: 0, irs: 0, withholding: "none", withheld: 0, settlement: 0, setAside: 0, balance: 0, openingBuffer: 0 });
    // An unknown choice falls back to the default rather than NaN.
    expect(budget({ withholding: "bogus" as never }).withholding).toBe("full");
    expect(result.months).toHaveLength(12);
  });

  it("uses the 2027 brackets and IAS for the income of 2027, where the planner starts", () => {
    expect(FREELANCER_BUDGET_YEARS).toEqual([2026, 2027]);
    expect(FREELANCER_BUDGET_EXAMPLE.year).toBe(2027);
    const result = budget({ year: 2027 });
    // 16,804.80 taxable: 8,666 × 12.2% + 4,409 × 15.2% + 3,729.80 × 20.7% = 2,499.4886.
    expect(result).toMatchObject({
      year: 2027, socialSecurity: 3595.2, taxableIncome: 16804.8, irs: 2499.49,
      // (3,595.20 + 2,499.49) / 12; January: 1,000 − 299.60 − 208.29 − 1,400.
      setAside: 507.89, openingBuffer: 907.89, balance: 1105.31,
    });
    // The 23% of art. 101 stays until the order of n.º 14 is published: 5,520 − 2,499.49.
    expect(budget({ year: 2027, withholding: "full" })).toMatchObject({ withheld: 5520, settlement: 3020.51 });
    // 12 × 555.39 = 6,664.68 × 21.4% = 1,426.24, from January on, whose quarter is still 2026's income.
    const capped = budget({ year: 2027, receipts: Array(12).fill(20_000), previousQuarter: 60_000 });
    expect(capped.months.map((row) => row.socialSecurity)).toEqual(Array(12).fill(1426.24));
    expect(budget({ receipts: Array(12).fill(20_000), previousQuarter: 60_000 }).months[11].socialSecurity).toBe(1379.35);
    expect(budget({ year: 2030 as never }).year).toBe(2027);
    expect(freelancerYearSources(2026).map(({ act }) => act)).toEqual(["Portaria n.º 480-A/2025/1"]);
    expect(freelancerYearSources(2027).map(({ act }) => act)).toEqual(["Lei n.º 71-D/2026", "Portaria n.º 620-E/2026/1"]);
  });
});
