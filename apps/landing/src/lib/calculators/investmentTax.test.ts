import { describe, expect, it } from "vitest";
import {
  HOLDING_BANDS,
  INVESTMENT_TAX_EXAMPLE,
  INVESTMENT_TAX_LIMITS,
  INVESTMENT_TAX_YEAR,
  INVESTMENT_TAX_YEARS,
  compulsoryAggregationCents,
  computeInvestmentTax,
  holdingBandFor,
  type InvestmentOperation,
  type InvestmentTaxInput,
} from "./investmentTax";
import { IRS_ANNUAL_TABLES_2026, IRS_INCOME_RULES_2027, solidaritySurchargeCents } from "./irsAnnual";

const sale = (patch: Partial<InvestmentOperation> = {}): InvestmentOperation => ({
  asset: "shares",
  days: 100,
  acquisition: 1_000,
  realisation: 1_500,
  expenses: 0,
  ...patch,
});

/** Sales of 2026 unless the test says otherwise, worked out by hand on that year's brackets. */
const withSales = (operations: readonly InvestmentOperation[], patch: Partial<InvestmentTaxInput> = {}) =>
  ({ ...INVESTMENT_TAX_EXAMPLE, year: 2026, operations, priorLosses: 0, otherIncome: 0, ...patch }) satisfies InvestmentTaxInput;

const compute = (input: InvestmentTaxInput) => {
  const calculation = computeInvestmentTax(input);
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
};

describe("investment tax", () => {
  it("keeps the bands of art. 43(5) in days, and nothing else", () => {
    expect(HOLDING_BANDS.map((band) => [band.id, band.fromDays, band.toDays, band.exclusionBp])).toEqual([
      ["underOneYear", 0, 364, 0],
      ["oneToTwoYears", 365, 730, 0],
      ["twoToFiveYears", 731, 1824, 1000],
      ["fiveToEightYears", 1825, 2919, 2000],
      ["eightYearsOrMore", 2920, null, 3000],
    ]);
    expect(holdingBandFor(0).id).toBe("underOneYear");
    expect(holdingBandFor(364).id).toBe("underOneYear");
    expect(holdingBandFor(365).id).toBe("oneToTwoYears");
    expect(holdingBandFor(731).id).toBe("twoToFiveYears");
    expect(holdingBandFor(1824).id).toBe("twoToFiveYears");
    expect(holdingBandFor(1825).id).toBe("fiveToEightYears");
    expect(holdingBandFor(2919).id).toBe("fiveToEightYears");
    expect(holdingBandFor(2920).id).toBe("eightYearsOrMore");
    expect(holdingBandFor(20_000).id).toBe("eightYearsOrMore");
  });

  it("works the example: gains less losses, the exclusion per sale, and the 28% against the aggregation", () => {
    const result = compute({ ...INVESTMENT_TAX_EXAMPLE, year: 2026 });

    // 1 490 + 195 + 192 of gains, and one sale at −404.
    expect(result.gains).toBe(1_877);
    expect(result.losses).toBe(404);
    expect(result.net).toBe(1_473);
    // 10% of 1 490 and 30% of 192.
    expect(result.excluded).toBe(206.6);
    expect(result.fees).toBe(27);
    expect(result.taxableBalance).toBe(1_266.4);
    expect(result.standaloneTax).toBe(354.59);
    expect(result.aggregatedTax).toBe(229.86);
    expect(result.difference).toBe(124.73);
    expect(result.chosen).toEqual({ kind: "aggregated", tax: 229.86 });
    expect(result.setAside).toBe(229.86);
    expect(result.isLoss).toBe(false);
    expect(result.compulsory.applies).toBe(false);
  });

  it("reads each sale's gain from its realisation, its acquisition and its costs", () => {
    const result = compute(withSales([sale({ acquisition: 1_000, realisation: 1_200, expenses: 20 })]));
    expect(result.operations[0].gain).toBe(180);
    expect(result.operations[0].taxed).toBe(180);
    expect(result.operations[0].excluded).toBe(0);
    expect(result.fees).toBe(20);
  });

  it("excludes a plain zero from a loss sold within two years, not a minus zero the page would show as -0,00 €", () => {
    const loss = compute(withSales([sale({ days: 400, acquisition: 2_000, realisation: 1_000 })]));
    expect(loss.operations[0].excluded).toBe(0);
  });

  it("excludes 10%, 20% and 30% of a sale held more than two years, a loss included", () => {
    for (const [days, percent] of [[800, 10], [2_000, 20], [5_000, 30]] as const) {
      const gain = compute(withSales([sale({ days, acquisition: 1_000, realisation: 2_000 })]));
      expect(gain.operations[0].exclusionPercent, String(days)).toBe(percent);
      expect(gain.operations[0].excluded, String(days)).toBe((1_000 * percent) / 100);
      expect(gain.taxableBalance, String(days)).toBe(1_000 - (1_000 * percent) / 100);

      const loss = compute(withSales([sale({ days, acquisition: 2_000, realisation: 1_000 })]));
      expect(loss.isLoss, String(days)).toBe(true);
      expect(loss.loss, String(days)).toBe(1_000 - (1_000 * percent) / 100);
      expect(loss.taxableBalance, String(days)).toBe(0);
    }
  });

  it("offsets one sale's loss against another's gain before the 28%", () => {
    const result = compute(
      withSales([
        sale({ days: 100, acquisition: 1_000, realisation: 1_000 }),
        sale({ days: 100, acquisition: 1_000, realisation: 600 }),
      ]),
    );
    expect(result.gains).toBe(0);
    expect(result.losses).toBe(400);
    expect(result.net).toBe(-400);
    expect(result.isLoss).toBe(true);
    expect(result.loss).toBe(400);
    expect(result.taxableBalance).toBe(0);
    expect(result.options).toEqual([]);
    expect(result.chosen).toBeNull();

    const after = compute(
      withSales([
        sale({ days: 100, acquisition: 1_000, realisation: 1_400 }),
        sale({ days: 100, acquisition: 1_000, realisation: 600 }),
      ]),
    );
    expect(after.net).toBe(0);
    expect(after.taxableBalance).toBe(0);
    expect(after.standaloneTax).toBe(0);
    expect(after.chosen).toBeNull();
    expect(after.isLoss).toBe(false);
  });

  it("adds the balance to the other income at the general rates, with the surcharge above 80 000", () => {
    const result = compute(withSales([sale({ acquisition: 0, realisation: 8_390 })], { otherIncome: 30_000 }));
    // 30 000 → 38 390 at the 2026 brackets, no surcharge below 80 000.
    expect(result.aggregatedTax).toBe(2_902.94);
    expect(result.standaloneTax).toBe(2_349.2);
    expect(result.chosen).toEqual({ kind: "standalone", tax: 2_349.2 });

    const high = compute(withSales([sale({ acquisition: 0, realisation: 10_000 })], { otherIncome: 90_000 }));
    expect(high.aggregatedTax).toBe(5_050);
    expect(high.standaloneTax).toBe(2_800);
    const solidarityCents = (income: number) => solidaritySurchargeCents(income, IRS_ANNUAL_TABLES_2026);
    expect(solidarityCents(9_000_000)).toBe(25_000);
    expect(solidarityCents(12_000_000)).toBe(100_000);
    expect(solidarityCents(26_000_000)).toBe(425_000 + 50_000);
    expect(solidarityCents(8_000_000)).toBe(0);
  });

  it("halves the income of a couple in joint taxation", () => {
    const operations = [sale({ acquisition: 0, realisation: 8_390 })];
    const single = compute(withSales(operations, { otherIncome: 30_000 }));
    const joint = compute(withSales(operations, { otherIncome: 30_000, joint: true }));
    expect(single.aggregatedTax).toBe(2_902.94);
    expect(joint.aggregatedTax).toBe(1_815.42);
  });

  it("makes englobamento compulsory on assets held under 365 days above the last bracket", () => {
    const below = compute(withSales([sale({ realisation: 5_000, acquisition: 0 })], { otherIncome: 80_000 }));
    expect(below.compulsory.applies).toBe(false);
    expect(below.options.map((option) => option.kind)).toEqual(["standalone", "aggregated"]);

    const atThreshold = compute(
      withSales([sale({ realisation: 5_000, acquisition: 0 })], { otherIncome: 81_634 }),
    );
    // 81 634 + 5 000 = 86 634, the last bracket of art. 68(1) for 2026.
    expect(compulsoryAggregationCents(2026)).toBe(8_663_400);
    expect(atThreshold.compulsory.applies).toBe(true);
    expect(atThreshold.compulsory.threshold).toBe(86_634);
    expect(atThreshold.compulsory.shortBalance).toBe(5_000);
    expect(atThreshold.options.map((option) => option.kind)).toEqual(["mixed", "aggregated"]);
    expect(atThreshold.mixedTax).toBe(2_355);
    expect(atThreshold.chosen).toEqual({ kind: "mixed", tax: 2_355 });
  });

  it("leaves the rest of the balance at 28% in the compulsory case", () => {
    const result = compute(
      withSales(
        [sale({ days: 100, acquisition: 0, realisation: 5_000 }), sale({ days: 4_000, acquisition: 3_000, realisation: 10_000 })],
        { otherIncome: 81_634 },
      ),
    );
    expect(result.compulsory.applies).toBe(true);
    // The eight-year sale keeps 30% of its 7 000 out of tax.
    expect(result.taxableBalance).toBe(5_000 + 4_900);
    expect(result.compulsory.shortBalance).toBe(5_000);
    // 5 000 at 44.6% plus 2.5% of surcharge, the remaining 4 900 at 28%.
    expect(result.mixedTax).toBe(3_727);
    expect(result.aggregatedTax).toBe(4_829.5);
    expect(result.chosen).toEqual({ kind: "mixed", tax: 3_727 });
  });

  it("does not make it compulsory when every sale was held a year or more", () => {
    const result = compute(withSales([sale({ days: 4_000, acquisition: 0, realisation: 50_000 })], { otherIncome: 200_000 }));
    expect(result.compulsory.applies).toBe(false);
    expect(result.compulsory.shortBalance).toBe(0);
    expect(result.options.map((option) => option.kind)).toEqual(["standalone", "aggregated"]);
    expect(result.chosen).toEqual({ kind: "standalone", tax: 9_800 });
  });

  it("counts the balance in the income the compulsory test compares with the last bracket", () => {
    const result = compute(withSales([sale({ realisation: 30_000, acquisition: 0 })], { otherIncome: 60_000 }));
    expect(result.compulsory.applies).toBe(true);
    expect(result.chosen?.kind).toBe("mixed");
  });

  it("only lets a carried-forward loss count in the aggregation, never at 28%", () => {
    const operations = [sale({ acquisition: 0, realisation: 10_000 })];
    const without = compute(withSales(operations));
    const withPrior = compute(withSales(operations, { priorLosses: 4_000 }));

    expect(withPrior.standaloneTax).toBe(without.standaloneTax);
    expect(withPrior.aggregatedTax).toBeLessThan(without.aggregatedTax);
    expect(withPrior.priorLosses).toBe(4_000);
    expect(withPrior.aggregatedTax).toBe(
      compute(withSales([sale({ acquisition: 0, realisation: 6_000 })])).aggregatedTax,
    );

    const moreThanTheBalance = compute(withSales(operations, { priorLosses: 50_000 }));
    expect(moreThanTheBalance.priorLosses).toBe(10_000);
    expect(moreThanTheBalance.aggregatedTax).toBe(0);
  });

  it("says where the sale is declared and that nothing was withheld", () => {
    const sales = [sale({ acquisition: 0, realisation: 1_000 })];
    expect(compute(withSales(sales, { broker: "portugal" })).declaration).toBe("anexoG");
    expect(compute(withSales(sales, { broker: "abroad" })).declaration).toBe("anexoJ");
    const result = compute(withSales(sales));
    expect(result.setAside).toBe(result.chosen?.tax);
  });

  it("taxes the sales of 2027 on the 2027 brackets, where the calculator starts", () => {
    expect(INVESTMENT_TAX_YEARS).toEqual([2026, 2027]);
    expect(INVESTMENT_TAX_YEAR).toBe(2027);
    const result = compute(INVESTMENT_TAX_EXAMPLE);
    // The balance, its exclusions and the 28% are those of 2026.
    expect(result).toMatchObject({ net: 1_473, excluded: 206.6, taxableBalance: 1_266.4, standaloneTax: 354.59 });
    // 12 000 → 13 266.40: 1 075 × 15.2% up to 13 075, then 191.40 × 20.7%.
    expect(result.aggregatedTax).toBe(203.02);
    expect(result.chosen).toEqual({ kind: "aggregated", tax: 203.02 });
  });

  it("moves the surcharge and the compulsory aggregation to 89 995 in 2027", () => {
    const surcharge = (income: number) => solidaritySurchargeCents(income, IRS_INCOME_RULES_2027);
    expect(surcharge(8_999_500)).toBe(0);
    // Art. 68-A(2): 160 005 × 2.5%, then 5% above 250 000.
    expect(surcharge(26_000_000)).toBe(400_013 + 50_000);

    const operations = [sale({ acquisition: 0, realisation: 5_000 })];
    const compulsory = (year: 2026 | 2027, otherIncome: number) =>
      compute(withSales(operations, { year, otherIncome })).compulsory;
    expect(compulsory(2026, 81_634)).toMatchObject({ applies: true, threshold: 86_634 });
    expect(compulsory(2027, 81_634)).toMatchObject({ applies: false, threshold: 89_995 });
    expect(compulsory(2027, 84_994.99).applies).toBe(false);
    expect(compulsory(2027, 84_995).applies).toBe(true);
    // 5 000 at 44.6%, with no surcharge up to 89 995 in 2027 and 2.5% of it in 2026.
    expect(compute(withSales(operations, { year: 2027, otherIncome: 84_995 })).mixedTax).toBe(2_230);
    expect(compute(withSales(operations, { year: 2026, otherIncome: 81_634 })).mixedTax).toBe(2_355);
  });

  it("puts a sale of 31 December 2026 and one of 1 January 2027 in different years", () => {
    const dated = (soldOn: string, days: number) => [sale({ acquiredOn: "2026-10-01", soldOn, days })];
    for (const [soldOn, days, year, other] of [["2026-12-31", 91, 2026, 2027], ["2027-01-01", 92, 2027, 2026]] as const) {
      expect(computeInvestmentTax(withSales(dated(soldOn, days), { year })).ok, soldOn).toBe(true);
      expect(computeInvestmentTax(withSales(dated(soldOn, days), { year: other })), soldOn)
        .toEqual({ ok: false, errors: { "0.soldOn": "year" } });
    }
  });

  it("refuses a negative or absurd amount, bad days and an empty year", () => {
    const negative = computeInvestmentTax(
      withSales([sale({ acquisition: -1, days: -3 })], { otherIncome: -1 }),
    );
    expect(negative.ok).toBe(false);
    if (negative.ok) throw new Error("expected errors");
    expect(negative.errors).toEqual({ "0.days": "days", "0.acquisition": "negative", otherIncome: "negative" });

    const tooLarge = computeInvestmentTax(
      withSales([sale({ realisation: 2e9, days: 20_000 })], { priorLosses: INVESTMENT_TAX_LIMITS.amount + 1 }),
    );
    expect(tooLarge.ok).toBe(false);
    if (tooLarge.ok) throw new Error("expected errors");
    expect(tooLarge.errors).toEqual({ "0.days": "tooLarge", "0.realisation": "tooLarge", priorLosses: "tooLarge" });

    const empty = computeInvestmentTax(withSales([]));
    expect(empty.ok).toBe(false);
    if (empty.ok) throw new Error("expected errors");
    expect(empty.errors).toEqual({ operations: "empty" });
  });
});
