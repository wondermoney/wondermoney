import { describe, expect, it } from "vitest";
import { IRS_JOVEM_2026, IRS_JOVEM_2027, irsJovemExemptionCents, irsJovemRateBp, validIrsJovem } from "./irsJovem";
import { computeNetSalary, NET_SALARY_EXAMPLE, type NetSalaryInput } from "./payroll";
import { computeIrsAnnual, computeIrsAnnualCouple, IRS_ANNUAL_EXAMPLE, IRS_ANNUAL_COUPLE_EXAMPLE, type IrsAnnualCoupleInput } from "./irsAnnual";

const jovem = { age: 25, year: 2, conditionsMet: true };
function salary(extra: Partial<NetSalaryInput> = {}) {
  const result = computeNetSalary({ ...NET_SALARY_EXAMPLE, grossMonthly: 2000, mealDaily: 0, ...extra });
  if (!result.ok) throw new Error("salary");
  return result.result;
}
function annual(year = 5, grossAnnual = 28000) {
  const outcome = computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, grossAnnual, socialSecurity: grossAnnual * .11,
    withholding: 3000, dependantAges: [], generalExpenses: 0, health: 0, education: 0, rent: 0,
    irsJovem: { ...jovem, year } });
  if (!outcome.ok) throw new Error("annual");
  return outcome.result;
}

describe("IRS Jovem 2026: art. 12.º-B", () => {
  it("uses the ten income years and caps the exemption itself at 55 IAS", () => {
    expect(Array.from({ length: 10 }, (_, i) => irsJovemRateBp(i + 1))).toEqual([10000, 7500, 7500, 7500, 5000, 5000, 5000, 2500, 2500, 2500]);
    expect(IRS_JOVEM_2026.capCents).toBe(2954215);
    expect(irsJovemExemptionCents(4000000, 2)).toBe(2954215);
    expect(irsJovemExemptionCents(2800000, 5)).toBe(1400000);
  });
  it("knows the 2027 limit and leaves both calculators on the 2026 one", () => {
    // 55 × 555,39 = 30 546,45; ÷ 14 = 2 181,89.
    expect(IRS_JOVEM_2027.capCents).toBe(3054645);
    expect(Math.round(IRS_JOVEM_2027.capCents / 14)).toBe(218189);
    expect(irsJovemExemptionCents(4000000, 2, IRS_JOVEM_2027.capCents)).toBe(3000000);
    expect(irsJovemExemptionCents(4100000, 2, IRS_JOVEM_2027.capCents)).toBe(3054645);
    expect(annual(1, 40000).exemptCents).toBe(IRS_JOVEM_2026.capCents);
  });
  it("requires age at year end, a valid income year and the remaining conditions", () => {
    expect(validIrsJovem({ ...jovem, age: 35, year: 10 })).toBe(true);
    for (const extra of [{ age: 36 }, { age: NaN }, { age: 25.5 }, { year: 0 }, { year: 11 }, { year: 2.5 }, { conditionsMet: false }]) {
      expect(validIrsJovem({ ...jovem, ...extra })).toBe(false);
      expect(computeNetSalary({ ...NET_SALARY_EXAMPLE, irsJovem: { ...jovem, ...extra } }).ok).toBe(false);
      expect(computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, irsJovem: { ...jovem, ...extra } }).ok).toBe(false);
    }
  });
});

describe("annual exemption with progression (arts. 12.º-B, 22.º and 25.º)", () => {
  it("applies the average rate including the exempt income, not the brackets on the reduced income", () => {
    const result = annual();
    // 28 000 − 14 000 exempt − 4 587,09 specific = 9 412,91 taxable.
    // Full progression base: 23 412,91; bracket tax = 4 088,27.
    expect(result.exemptCents).toBe(1400000);
    expect(result.taxableIncomeCents).toBe(941291);
    expect(result.progressionIncomeCents).toBe(2341291);
    expect(result.coletaCents).toBe(Math.round(408827 * 941291 / 2341291));
    expect(result.balanceCents).toBe(result.taxCents - 300000);
  });
  it("has no tax in the fully exempt case and does not deduct from exempt income", () => {
    expect(annual(1)).toMatchObject({ exemptCents: 2800000, specificDeductionCents: 0, taxableIncomeCents: 0, taxCents: 0 });
    expect(annual(2, 12000)).toMatchObject({ specificDeductionCents: 300000, taxableIncomeCents: 0, taxCents: 0 });
    expect(annual(1, 40000).exemptCents).toBe(2954215);
  });
  it("applies a separate cap per holder and includes exempt income before the joint quotient", () => {
    const youngHolder = { ...IRS_ANNUAL_COUPLE_EXAMPLE.holders[0], grossAnnual: 40000, irsJovem: { ...jovem, year: 1 } };
    const input: IrsAnnualCoupleInput = { ...IRS_ANNUAL_COUPLE_EXAMPLE, holders: [youngHolder, youngHolder] };
    const outcome = computeIrsAnnualCouple(input);
    if (!outcome.ok || !outcome.comparison.joint) throw new Error("couple");
    expect(outcome.comparison.joint.exemptCents).toBe(5908430);
    expect(outcome.comparison.separate.map(s => s.exemptCents)).toEqual([2954215, 2954215]);
    const joint = outcome.comparison.joint;
    expect(joint.bracketIncomeCents).toBe(Math.round(joint.progressionIncomeCents / 2));
  });
});

describe("withholding: effective rate on the non-exempt share (art. 99.º-F and AT 20274/2025)", () => {
  it("keeps Social Security and applies 15.07% to 500 euros, rounded down to whole euros", () => {
    const standard = salary();
    const result = salary({ irsJovem: jovem });
    expect(standard.monthly.withholdingCents).toBe(30134);
    expect(result.monthly.withholdingCents).toBe(7500);
    expect(result.monthly.socialSecurityCents).toBe(22000);
    expect(result.monthly.netCents).toBe(170500);
    expect(result.annual.withholdingCents).toBe(14 * 7500);
  });
  it("caps each full remuneration at 55 IAS / 14 and taxes allowances autonomously in twelfths", () => {
    // 3000: full tax 663,14 => 22,10%; exempt min(2250, 2110,15) => 889,85 taxable.
    expect(salary({ grossMonthly: 3000, irsJovem: jovem }).monthly.withholdingCents).toBe(19600);
    const full = salary({ irsJovem: jovem });
    const twelfths = salary({ irsJovem: jovem, allowances: "twelfths" });
    expect(twelfths.monthly.withholdingCents).toBe(8750);
    expect(twelfths.annual.withholdingCents).toBe(full.annual.withholdingCents);
    expect(twelfths.allowancePayment).toBeNull();
  });
  it.each(["mainland", "azores", "madeira"] as const)("keeps the correct full-income regional table in %s", region => {
    const full = salary({ region });
    const reduced = salary({ region, irsJovem: { ...jovem, year: 1 } });
    expect(reduced.monthly.withholdingCents).toBe(0);
    expect(reduced.monthly.socialSecurityCents).toBe(full.monthly.socialSecurityCents);
  });
});
