import { IRS_ANNUAL_EXAMPLE, computeIrsAnnual } from "@/lib/calculators/irsAnnual";
import { NET_SALARY_EXAMPLE, computeNetSalary } from "@/lib/calculators/payroll";
import { IRS_JOVEM_2026, IRS_JOVEM_2027 } from "@/lib/calculators/irsJovem";
import { formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";

/** One independently hand-worked test covers each example; the page formats the engine's values. */
export function buildIrsJovemGuide(locale: Lang, mode: "annual" | "payroll") {
  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const common = {
    cap: money(IRS_JOVEM_2026.capCents), monthlyCap: money(Math.round(IRS_JOVEM_2026.capCents / 14)), date: formatLongDate(locale, IRS_JOVEM_2026.reviewed),
    cap2027: money(IRS_JOVEM_2027.capCents), monthlyCap2027: money(Math.round(IRS_JOVEM_2027.capCents / 14)), date2027: formatLongDate(locale, IRS_JOVEM_2027.reviewed),
  };
  if (mode === "annual") {
    const input = { ...IRS_ANNUAL_EXAMPLE, grossAnnual: 28000, socialSecurity: 3080, withholding: 0,
      dependantAges: [], generalExpenses: 0, health: 0, education: 0, rent: 0 };
    const standard = computeIrsAnnual(input);
    const jovem = computeIrsAnnual({ ...input, irsJovem: { age: 25, year: 5, conditionsMet: true } });
    if (!standard.ok || !jovem.ok) throw new Error("IRS Jovem annual example");
    const result = jovem.result;
    return { ...common, gross: money(2800000), ss: money(308000), exempt: money(result.exemptCents),
      specific: money(result.specificDeductionCents), taxable: money(result.taxableIncomeCents),
      progression: money(result.progressionIncomeCents), young: money(result.taxCents), standard: money(standard.result.taxCents) };
  }
  const input = { ...NET_SALARY_EXAMPLE, grossMonthly: 2000, mealDaily: 0 };
  const standard = computeNetSalary(input);
  const jovem = computeNetSalary({ ...input, irsJovem: { age: 25, year: 2, conditionsMet: true } });
  if (!standard.ok || !jovem.ok) throw new Error("IRS Jovem payroll example");
  return { ...common, gross: money(200000), ss: money(jovem.result.monthly.socialSecurityCents),
    standard: money(standard.result.monthly.withholdingCents), rate: formatPercent(locale, 15.07, { decimals: 2 }),
    taxable: money(50000), young: money(jovem.result.monthly.withholdingCents), net: money(jovem.result.monthly.netCents) };
}
