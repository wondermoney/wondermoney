import { describe, expect, it } from "vitest";
import { ANNUAL_IRS_BRACKETS_2026, ANNUAL_IRS_BRACKETS_2027, annualBracketTaxCents } from "./payroll";
import {
  CAPITAL_GAINS_EXAMPLE, CAPITAL_GAINS_LIMITS, CAPITAL_GAINS_TABLES, LETTING_RENT_LIMIT, computeCapitalGains,
  type CapitalGainsInput,
} from "./propertyCapitalGains";

/** The worked example sold in 2026: these results stay as they were before the 2027 rules. */
const SALE_2026: CapitalGainsInput = { ...CAPITAL_GAINS_EXAMPLE, saleYear: 2026 };

function resultFor(overrides: Partial<CapitalGainsInput> = {}) {
  const calculation = computeCapitalGains({ ...SALE_2026, ...overrides });
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
}
const errorsFor = (overrides: Partial<CapitalGainsInput>) => {
  const calculation = computeCapitalGains({ ...SALE_2026, ...overrides });
  return calculation.ok ? {} : calculation.errors;
};

describe("property capital gains", () => {
  it("updates the purchase value by the coefficient and deducts expenses (worked example)", () => {
    // 150,000 x 1.23 = 184,500; expenses 6,000 + 10,000 + 9,000; gain 300,000 - 184,500 - 25,000.
    const r = resultFor();
    expect(r).toMatchObject({
      coefficientApplied: true, coefficient: 1.23, adjustedPurchase: 184_500, expenses: 25_000,
      gain: 90_500, taxableGain: 90_500, includedIncome: 45_250, exemptPercent: 0,
    });
    const extra = annualBracketTaxCents(7_525_000) - annualBracketTaxCents(3_000_000);
    expect(r.extraTax).toBe(extra / 100);
    expect(r.cashAfter).toBe(300_000 - 9_000 - extra / 100);
  });

  it("taxes only half of the gain at the marginal rate (hand-checked: 12.2% bracket)", () => {
    // Gain 10,000 with no other income: 5,000 included, all inside the first bracket.
    const r = resultFor({
      saleValue: 110_000, purchaseValue: 100_000, purchaseYear: 2025, purchaseMonth: 1, saleMonth: 12,
      purchaseExpenses: 0, worksExpenses: 0, saleExpenses: 0, otherIncome: 0,
    });
    expect(r).toMatchObject({ gain: 10_000, includedIncome: 5_000, extraTax: 610 });
  });

  it("applies the coefficient only after more than 24 months", () => {
    const base = { purchaseYear: 2024, purchaseMonth: 6 } as const;
    expect(resultFor({ ...base, saleMonth: 6 })).toMatchObject({ monthsHeld: 24, coefficientApplied: false, coefficient: 1 });
    expect(resultFor({ ...base, saleMonth: 7 })).toMatchObject({ monthsHeld: 25, coefficientApplied: true, coefficient: 1.02 });
  });

  it("stores the 2026 coefficients for every year from 1989", () => {
    const years = Object.keys(CAPITAL_GAINS_TABLES.coefficients).map(Number);
    expect(Math.min(...years)).toBe(1989);
    expect(Math.max(...years)).toBe(2025);
    expect(years).toHaveLength(2025 - 1989 + 1);
    expect(CAPITAL_GAINS_TABLES.coefficients[1989]).toBe(307);
    expect(CAPITAL_GAINS_TABLES.coefficients[2018]).toBe(120);
    expect(CAPITAL_GAINS_TABLES.coefficients[2014]).toBe(123);
  });

  it("excludes the whole gain when the net proceeds are reinvested, and part of it in proportion", () => {
    const full = resultFor({ ownPermanentHome: true, reinvested: 300_000 });
    expect(full).toMatchObject({ exemptPercent: 100, taxableGain: 0, includedIncome: 0, extraTax: 0 });
    // Net proceeds 300,000 - 100,000 loan = 200,000; reinvesting 100,000 excludes 50%.
    const part = resultFor({ ownPermanentHome: true, loanRepaid: 100_000, reinvested: 100_000 });
    expect(part).toMatchObject({ exemptPercent: 50, taxableGain: 45_250, includedIncome: 22_625 });
    expect(resultFor({ ownPermanentHome: true, reinvested: 0 })).toMatchObject({ exemptPercent: 0, taxableGain: 90_500 });
    // Reinvesting more than the proceeds never excludes more than 100%.
    expect(resultFor({ ownPermanentHome: true, reinvested: 900_000 }).exemptPercent).toBe(100);
  });

  it("ignores the reinvestment fields when the property is not the own permanent home", () => {
    expect(resultFor({ ownPermanentHome: false, reinvested: 300_000 }).exemptPercent).toBe(0);
    expect(errorsFor({ ownPermanentHome: false, reinvested: NaN })).toEqual({});
  });

  it("treats a loan repaid equal to the sale value as nothing left to reinvest", () => {
    expect(resultFor({ ownPermanentHome: true, loanRepaid: 300_000, reinvested: 0 }).exemptPercent).toBe(100);
    expect(errorsFor({ ownPermanentHome: true, loanRepaid: 300_001 }).loanRepaid).toBe("loanTooLarge");
  });

  it("reports a loss without tax and keeps the proceeds untaxed", () => {
    const r = resultFor({ saleValue: 120_000, purchaseValue: 150_000, purchaseYear: 2025, purchaseMonth: 1 });
    expect(r.isLoss).toBe(true);
    expect(r.gain).toBeLessThan(0);
    expect(r).toMatchObject({ taxableGain: 0, includedIncome: 0, extraTax: 0, cashAfter: 111_000 });
  });

  it("splits the extra income between spouses with joint taxation", () => {
    const single = resultFor({ otherIncome: 60_000 });
    const joint = resultFor({ otherIncome: 60_000, joint: true });
    const half = (v: number) => annualBracketTaxCents(v / 2);
    expect(joint.extraTax).toBe((2 * (half(6_000_000 + 4_525_000) - half(6_000_000))) / 100);
    expect(joint.extraTax).toBeLessThan(single.extraTax);
  });

  it("pays more tax on the same gain when other income is higher (marginal rates)", () => {
    expect(resultFor({ otherIncome: 150_000 }).extraTax).toBeGreaterThan(resultFor({ otherIncome: 0 }).extraTax);
  });

  it("handles a very large sale and a zero gain", () => {
    const large = resultFor({ saleValue: CAPITAL_GAINS_LIMITS.amount, purchaseValue: 1_000, otherIncome: 1_000_000 });
    expect(Number.isFinite(large.extraTax)).toBe(true);
    expect(large.extraTax).toBeGreaterThan(0);
    const zero = resultFor({
      saleValue: 100_000, purchaseValue: 100_000, purchaseYear: 2025, purchaseMonth: 1, saleMonth: 6,
      purchaseExpenses: 0, worksExpenses: 0, saleExpenses: 0,
    });
    expect(zero).toMatchObject({ gain: 0, isLoss: false, extraTax: 0 });
  });

  describe("tax value floor on the sale value (art. 44(2) CIRS, art. 12(1) CIMT)", () => {
    it("computes the gain on the VPT when it is above the price, and keeps the proceeds on the price", () => {
      // Worked example: price 300,000, VPT 350,000. IMT of the sale is assessed on 350,000 (art. 12(1) CIMT), so the
      // realisation value is 350,000: gain 350,000 - 184,500 - 25,000 = 140,500, half of it (70,250) added to income.
      const r = resultFor({ taxValue: 350_000 });
      expect(r).toMatchObject({
        taxValueApplied: true, realizationValue: 350_000, gain: 140_500, taxableGain: 140_500, includedIncome: 70_250,
      });
      const extra = annualBracketTaxCents(3_000_000 + 7_025_000) - annualBracketTaxCents(3_000_000);
      expect(r.extraTax).toBe(extra / 100);
      // The cash received is still the price.
      expect(r.cashAfter).toBe(300_000 - 9_000 - extra / 100);
    });

    it("keeps the price when the VPT is lower, equal, zero or not entered", () => {
      const current = resultFor();
      expect(current).toMatchObject({ taxValueApplied: false, realizationValue: 300_000, gain: 90_500 });
      for (const taxValue of [undefined, Number.NaN, 0, 120_000, 300_000]) {
        expect(resultFor({ taxValue })).toEqual(current);
      }
    });

    it("turns a declared loss into a gain when the VPT is high enough", () => {
      // Price 120,000 under a 150,000 purchase (no coefficient, held 17 months): a loss of 55,000 on the price.
      const base = { saleValue: 120_000, purchaseValue: 150_000, purchaseYear: 2025, purchaseMonth: 1 } as const;
      expect(resultFor(base).isLoss).toBe(true);
      // VPT 200,000: 200,000 - 150,000 - 25,000 = 25,000 of gain.
      expect(resultFor({ ...base, taxValue: 200_000 })).toMatchObject({ isLoss: false, gain: 25_000, includedIncome: 12_500 });
    });

    it("measures a partial reinvestment against the realisation value net of the loan (art. 10(5)(a) and (12))", () => {
      // Realisation 350,000 - loan 100,000 = 250,000; reinvesting 125,000 excludes 50% of the 140,500 gain.
      const r = resultFor({ taxValue: 350_000, ownPermanentHome: true, loanRepaid: 100_000, reinvested: 125_000 });
      expect(r).toMatchObject({ exemptPercent: 50, taxableGain: 70_250, includedIncome: 35_125 });
    });

    it("rejects a negative or huge VPT", () => {
      expect(errorsFor({ taxValue: -1 }).taxValue).toBe("negative");
      expect(errorsFor({ taxValue: CAPITAL_GAINS_LIMITS.amount + 1 }).taxValue).toBe("tooLarge");
      expect(errorsFor({ taxValue: Number.NaN })).toEqual({});
    });
  });

  it("validates empty, zero, negative, huge and out-of-range values", () => {
    expect(errorsFor({ saleValue: NaN }).saleValue).toBe("required");
    expect(errorsFor({ saleValue: 0 }).saleValue).toBe("zero");
    expect(errorsFor({ purchaseValue: -1 }).purchaseValue).toBe("negative");
    expect(errorsFor({ saleValue: CAPITAL_GAINS_LIMITS.amount + 1 }).saleValue).toBe("tooLarge");
    expect(errorsFor({ otherIncome: NaN }).otherIncome).toBe("required");
    expect(errorsFor({ purchaseYear: 1988 }).purchaseYear).toBe("yearTooOld");
    expect(errorsFor({ purchaseYear: 2027 }).purchaseYear).toBe("yearTooNew");
    expect(errorsFor({ purchaseMonth: 13 }).purchaseMonth).toBe("month");
    expect(errorsFor({ purchaseYear: 2026, purchaseMonth: 8, saleMonth: 3 }).purchaseMonth).toBe("afterSale");
    expect(computeCapitalGains({ ...CAPITAL_GAINS_EXAMPLE, saleValue: NaN }).ok).toBe(false);
  });
});

describe("property capital gains for sales in 2027", () => {
  const sale2027 = (overrides: Partial<CapitalGainsInput> = {}) => resultFor({ saleYear: 2027, ...overrides });
  const tax2027 = (value: number) => annualBracketTaxCents(value, ANNUAL_IRS_BRACKETS_2027);

  it("keeps the 2026 rates on the 2027 limits, and meets the average rate the law prints", () => {
    expect(ANNUAL_IRS_BRACKETS_2027.map((row) => row.rateBp)).toEqual(ANNUAL_IRS_BRACKETS_2026.map((row) => row.rateBp));
    // Lei n.º 71-D/2026, art. 92.º: 26.104% is the average rate at 48,373 euros.
    expect(tax2027(4_837_300) / 4_837_300).toBeCloseTo(0.26104, 5);
  });

  it("taxes a December 2026 sale by the 2026 brackets and a January 2027 sale by the 2027 ones", () => {
    const december = resultFor({ saleYear: 2026, saleMonth: 12 });
    const january = sale2027({ saleMonth: 1 });
    expect(january.gain).toBe(december.gain);
    expect(december.extraTax).toBe((annualBracketTaxCents(7_525_000) - annualBracketTaxCents(3_000_000)) / 100);
    expect(january.extraTax).toBe((tax2027(7_525_000) - tax2027(3_000_000)) / 100);
    expect(january.extraTax).toBeLessThan(december.extraTax);
  });

  it("uses the coefficients published for 2026 and flags them", () => {
    expect(sale2027()).toMatchObject({ coefficient: 1.23, coefficientFromEarlierYear: true });
    expect(resultFor()).toMatchObject({ coefficient: 1.23, coefficientFromEarlierYear: false });
    // Without a coefficient there's nothing to replace: bought in 2026, or exactly 24 months before.
    expect(sale2027({ purchaseYear: 2026, purchaseMonth: 1, saleMonth: 12 })).toMatchObject({
      monthsHeld: 23, coefficientApplied: false, coefficientFromEarlierYear: false,
    });
    expect(sale2027({ purchaseYear: 2025, purchaseMonth: 6, saleMonth: 6 }).coefficientFromEarlierYear).toBe(false);
  });

  it("accepts a purchase in 2027 only for a sale in 2027", () => {
    expect(errorsFor({ saleYear: 2027, purchaseYear: 2027, purchaseMonth: 1 })).toEqual({});
    expect(errorsFor({ saleYear: 2027, purchaseYear: 2027, purchaseMonth: 8, saleMonth: 3 }).purchaseMonth).toBe("afterSale");
    expect(errorsFor({ saleYear: 2027, purchaseYear: 2028 }).purchaseYear).toBe("yearTooNew");
  });

  describe("home for the buyer or a tenant (art. 10(32) and (33) CIRS)", () => {
    it("excludes the gain up to 300,000 euros and counts 25% of it up to 500,000", () => {
      expect(sale2027({ relief: "homeUse", saleValue: 300_000 })).toMatchObject({
        reliefOutcome: "excluded", gain: 90_500, excludedGain: 90_500, taxableGain: 0, includedIncome: 0, extraTax: 0,
      });
      expect(sale2027({ relief: "homeUse", saleValue: 300_000.01 })).toMatchObject({
        reliefOutcome: "reduced", inclusionPercent: 25, taxableGain: 90_500.01, includedIncome: 22_625,
      });
      // 500,000 - 184,500 - 25,000 = 290,500; a quarter is 72,625.
      const top = sale2027({ relief: "homeUse", saleValue: 500_000 });
      expect(top).toMatchObject({ reliefOutcome: "reduced", taxableGain: 290_500, includedIncome: 72_625 });
      expect(top.extraTax).toBe((tax2027(3_000_000 + 7_262_500) - tax2027(3_000_000)) / 100);
      expect(sale2027({ relief: "homeUse", saleValue: 500_000.01 })).toMatchObject({
        reliefOutcome: "aboveLimit", inclusionPercent: 50, excludedGain: 0,
      });
    });

    it("checks the limits on the realisation value, the VPT when it is above the price", () => {
      expect(sale2027({ relief: "homeUse", taxValue: 350_000 })).toMatchObject({ reliefOutcome: "reduced", realizationValue: 350_000 });
      expect(sale2027({ relief: "loanAll", taxValue: 350_000 }).reliefOutcome).toBe("aboveLimit");
    });
  });

  describe("money used on a home loan (art. 10(37) and (38) CIRS)", () => {
    it("excludes up to 50,000 euros of the gain when all the money left repays the loan", () => {
      const over = sale2027({ relief: "loanAll" });
      expect(over).toMatchObject({ reliefOutcome: "loanExcluded", excludedGain: 50_000, taxableGain: 40_500, includedIncome: 20_250 });
      // 259,500 - 184,500 - 25,000 = 50,000 exactly.
      expect(sale2027({ relief: "loanAll", saleValue: 259_500 })).toMatchObject({ gain: 50_000, excludedGain: 50_000, extraTax: 0 });
      expect(sale2027({ relief: "loanAll", saleValue: 259_500.02 })).toMatchObject({ excludedGain: 50_000, taxableGain: 0.02 });
      expect(sale2027({ relief: "loanAll", saleValue: 300_000.01 })).toMatchObject({ reliefOutcome: "aboveLimit", excludedGain: 0 });
    });

    it("says that a part payment isn't calculated, and excludes nothing", () => {
      const { reliefOutcome, ...part } = sale2027({ relief: "loanPart" });
      const { reliefOutcome: none, ...general } = sale2027();
      expect(reliefOutcome).toBe("loanPartNotCalculated");
      expect(none).toBe("none");
      expect(part).toEqual(general);
      expect(sale2027({ relief: "loanPart", saleValue: 300_000.01 }).reliefOutcome).toBe("aboveLimit");
    });
  });

  it("ignores the new rules for a 2026 sale, the own permanent home and a loss", () => {
    for (const relief of ["homeUse", "loanAll", "loanPart"] as const) {
      expect(resultFor({ saleYear: 2026, saleMonth: 12, relief })).toEqual(resultFor({ saleYear: 2026, saleMonth: 12 }));
      const ownHome = { ownPermanentHome: true, reinvested: 100_000 } as const;
      expect(sale2027({ ...ownHome, relief })).toEqual(sale2027(ownHome));
      expect(sale2027({ saleValue: 120_000, relief })).toMatchObject({ isLoss: true, reliefOutcome: "none", extraTax: 0 });
    }
  });
});

describe("gains reinvested in homes to let (art. 10(7) and (12) CIRS)", () => {
  const letting = (overrides: Partial<CapitalGainsInput> = {}) => resultFor({ relief: "letting", ...overrides });

  it("applies the same share to sales on both sides of the turn of the year", () => {
    for (const sale of [{ saleYear: 2026, saleMonth: 1 }, { saleYear: 2026, saleMonth: 12 }, { saleYear: 2027, saleMonth: 1 }] as const) {
      expect(letting({ ...sale, lettingReinvested: 300_000 })).toMatchObject({ exemptPercent: 100, taxableGain: 0, extraTax: 0 });
      // Half of the 300,000 reinvested excludes half of the 90,500 gain.
      expect(letting({ ...sale, lettingReinvested: 150_000 })).toMatchObject({
        exemptPercent: 50, taxableGain: 45_250, includedIncome: 22_625, reliefOutcome: "none",
      });
      expect(letting({ ...sale, lettingReinvested: 0 })).toEqual(resultFor(sale));
    }
  });

  it("measures the share on the realisation value net of the loan, and takes the loan off the cash left", () => {
    // 300,000 - 100,000 = 200,000 to reinvest.
    const r = letting({ loanRepaid: 100_000, lettingReinvested: 50_000 });
    expect(r).toMatchObject({ exemptPercent: 25, taxableGain: 67_875 });
    expect(r.cashAfter).toBe(Math.round((300_000 - 9_000 - 100_000 - r.extraTax) * 100) / 100);
    expect(letting({ taxValue: 350_000, loanRepaid: 100_000, lettingReinvested: 125_000 }).exemptPercent).toBe(50);
    expect(letting({ loanRepaid: 100_000, lettingReinvested: 200_000 }).exemptPercent).toBe(100);
    expect(letting({ loanRepaid: 100_000, lettingReinvested: 900_000 }).exemptPercent).toBe(100);
  });

  it("adds the homes to let to the next permanent home when the one sold was the own home", () => {
    const own = { ownPermanentHome: true, loanRepaid: 100_000 } as const;
    expect(resultFor({ ...own, reinvested: 100_000, lettingReinvested: 50_000 })).toMatchObject({ exemptPercent: 75, taxableGain: 22_625 });
    expect(resultFor({ ...own, reinvested: 150_000, lettingReinvested: 50_000 }).exemptPercent).toBe(100);
    expect(resultFor({ ...own, reinvested: 0, lettingReinvested: 50_000 }).exemptPercent).toBe(25);
  });

  it("doesn't exclude anything when the loan takes the whole sale value, and says so", () => {
    expect(letting({ loanRepaid: 299_999, lettingReinvested: 0 })).toMatchObject({ exemptPercent: 0, reliefOutcome: "none" });
    expect(letting({ loanRepaid: 300_000, lettingReinvested: 50_000 })).toMatchObject({
      exemptPercent: 0, taxableGain: 90_500, reliefOutcome: "lettingNothingLeft",
    });
  });

  it("checks the amounts only when the rule is chosen, and leaves everybody else's result alone", () => {
    expect(errorsFor({ relief: "letting", lettingReinvested: NaN }).lettingReinvested).toBe("required");
    expect(errorsFor({ relief: "letting", loanRepaid: 300_001 }).loanRepaid).toBe("loanTooLarge");
    expect(errorsFor({ lettingReinvested: NaN, loanRepaid: NaN })).toEqual({});
    expect(resultFor({ lettingReinvested: 300_000, loanRepaid: 100_000 })).toEqual(resultFor());
    for (const relief of ["homeUse", "loanAll", "loanPart"] as const) {
      const sale = { saleYear: 2027, relief } as const;
      expect(resultFor({ ...sale, lettingReinvested: 300_000, loanRepaid: 100_000 })).toEqual(resultFor(sale));
    }
  });

  it("keeps the rent limit at two and a half times the 2026 minimum wage", () => {
    expect(LETTING_RENT_LIMIT).toBe(920 * 2.5);
  });
});

describe("own home sold by a pensioner or at 65, with the money put into savings products (art. 10(10) CIRS)", () => {
  const own = { ownPermanentHome: true, retiredOr65: true, loanRepaid: 100_000 } as const;

  it("excludes the share of the net proceeds put into the products, in both years", () => {
    // 300,000 - 100,000 = 200,000 to put into the products.
    for (const sale of [{ saleYear: 2026, saleMonth: 12 }, { saleYear: 2027, saleMonth: 1 }] as const) {
      expect(resultFor({ ...sale, ...own, savingsReinvested: 200_000 })).toMatchObject({ exemptPercent: 100, extraTax: 0 });
      expect(resultFor({ ...sale, ...own, savingsReinvested: 199_980 }).exemptPercent).toBe(99.99);
      expect(resultFor({ ...sale, ...own, savingsReinvested: 50_000 })).toMatchObject({
        exemptPercent: 25, taxableGain: 67_875, reliefOutcome: "none",
      });
      expect(resultFor({ ...sale, ...own, savingsReinvested: 900_000 }).exemptPercent).toBe(100);
    }
  });

  it("adds to the next permanent home", () => {
    expect(resultFor({ ...own, reinvested: 100_000, savingsReinvested: 50_000 })).toMatchObject({
      exemptPercent: 75, taxableGain: 22_625, reliefOutcome: "none",
    });
    expect(resultFor({ ...own, reinvested: 150_000, savingsReinvested: 50_000 }).exemptPercent).toBe(100);
  });

  it("leaves the savings out and says so when there are homes to let too", () => {
    const withLetting = { ...own, reinvested: 50_000, lettingReinvested: 50_000 } as const;
    const { reliefOutcome, ...both } = resultFor({ ...withLetting, savingsReinvested: 50_000 });
    const { reliefOutcome: none, ...withoutSavings } = resultFor(withLetting);
    expect(reliefOutcome).toBe("savingsWithLettingNotCalculated");
    expect(none).toBe("none");
    expect(both).toEqual(withoutSavings);
    // Nothing is missing when the homes already exclude the whole gain, or when there is a loss.
    expect(resultFor({ ...withLetting, lettingReinvested: 150_000, savingsReinvested: 50_000 }).reliefOutcome).toBe("none");
    expect(resultFor({ ...withLetting, saleValue: 120_000, savingsReinvested: 50_000 }).reliefOutcome).toBe("none");
  });

  it("ignores the amount for everybody else", () => {
    const amount = { savingsReinvested: 100_000 } as const;
    expect(resultFor({ ...own, ...amount, retiredOr65: false })).toEqual(resultFor({ ...own, retiredOr65: false }));
    expect(resultFor({ retiredOr65: true, ...amount })).toEqual(resultFor());
    expect(resultFor({ relief: "letting", lettingReinvested: 50_000, retiredOr65: true, ...amount })).toEqual(
      resultFor({ relief: "letting", lettingReinvested: 50_000 }),
    );
    expect(errorsFor({ ...own, retiredOr65: false, savingsReinvested: NaN })).toEqual({});
    expect(errorsFor({ ...own, savingsReinvested: NaN }).savingsReinvested).toBe("required");
    expect(errorsFor({ ...own, savingsReinvested: -1 }).savingsReinvested).toBe("negative");
  });
});
