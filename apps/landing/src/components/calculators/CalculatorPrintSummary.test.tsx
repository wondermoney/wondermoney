// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IRS_ANNUAL_COUPLE_EXAMPLE,
  IRS_ANNUAL_EXAMPLE,
  IRS_ANNUAL_TABLES_2026,
  computeIrsAnnual,
  computeIrsAnnualCouple,
} from "@/lib/calculators/irsAnnual";
import { IRS_JOVEM_SOURCES } from "@/lib/calculators/irsJovem";
import {
  HOME_PURCHASE_COSTS,
  HOME_PURCHASE_EXAMPLE,
  PURCHASE_TAXES_TABLES,
  computeHomePurchaseCash,
} from "@/lib/calculators/purchaseTaxes";
import { SAVINGS_CERTIFICATES_BASE_RATE } from "@/lib/calculators/data/savingsCertificatesRate";
import { MORTGAGE_EXAMPLE, computeMortgage } from "@/lib/calculators/mortgage";
import { IRS_JOVEM_2026 } from "@/lib/calculators/irsJovem";
import { NET_SALARY_EXAMPLE, WITHHOLDING_TABLES_REVIEWED, computeNetSalary } from "@/lib/calculators/payroll";
import { PROPERTY_TAX_EXAMPLE, PROPERTY_TAX_REVIEWED, computePropertyTax } from "@/lib/calculators/propertyTax";
import { RENT_UPDATE_EXAMPLE, RENT_UPDATE_LIMITS_2026, computeRentUpdate } from "@/lib/calculators/rentUpdate";
import { SAVINGS_CERTIFICATES_EXAMPLE, computeSavingsCertificates } from "@/lib/calculators/savingsCertificates";
import { toCanonicalUrl } from "@/lib/decisionPaths";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { toLocalizedPath, type ToolRouteId } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { formatSummaryDate } from "./CalculatorPrintSummary";
import {
  formatSourceMonth,
  irsAnnualSources,
  irsJovemSources,
  netSalarySources,
  propertyTaxSources,
  purchaseTaxesSources,
  rentUpdateSources,
  savingsCertificatesSources,
} from "./calculatorSources";

vi.mock("@/lib/gtm", () => ({ pushGtmEvent: () => undefined, getPageType: () => "tools/test" }));

const { default: IrsAnnualCalculatorComp } = await import("./IrsAnnualCalculatorComp");
const { default: PurchaseTaxesCalculatorComp } = await import("./PurchaseTaxesCalculatorComp");
const { default: MortgageCalculatorComp } = await import("./MortgageCalculatorComp");
const { default: RentUpdateCalculatorComp } = await import("./RentUpdateCalculatorComp");
const { default: PropertyTaxCalculatorComp } = await import("./PropertyTaxCalculatorComp");
const { default: NetSalaryCalculatorComp } = await import("./NetSalaryCalculatorComp");
const { default: SavingsCertificatesCalculatorComp } = await import("./SavingsCertificatesCalculatorComp");

const GENERATED = new Date("2026-12-03T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(GENERATED);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const summary = (routeId: string) => {
  const node = document.querySelector<HTMLElement>(`[data-print-summary="${routeId}"]`);
  if (!node) throw new Error(`no print summary for ${routeId}`);
  return node;
};

/** Each row of the summary's tables as its cells' text, so a label is checked beside its value. */
const rows = (node: HTMLElement) =>
  Array.from(node.querySelectorAll("tr")).map((row) =>
    Array.from(row.children).map((cell) => cell.textContent?.trim() ?? ""),
  );

const expectRow = (node: HTMLElement, ...cells: string[]) => expect(rows(node)).toContainEqual(cells);

/** The parts every summary carries: hidden on screen, the dates, the page's URL and the sources. */
function expectFrame(node: HTMLElement, locale: Lang, routeId: ToolRouteId, reviewed: string[]) {
  const t = getTranslations(locale);
  // Print only: hidden on screen, shown by the print rules.
  expect(node.classList.contains("print-summary")).toBe(true);
  expect(node.classList.contains("hidden")).toBe(true);
  expect(node.classList.contains("print:block")).toBe(true);
  expect(node.querySelector("[data-print-summary-generated]")?.textContent).toContain(
    t("tools.printSummary.generatedOn", { date: formatSummaryDate(locale, GENERATED) }),
  );
  const reviewedLine = node.querySelector("[data-print-summary-reviewed]")?.textContent ?? "";
  for (const date of reviewed) expect(reviewedLine).toContain(formatSummaryDate(locale, date));
  // A tool that reads no dated data prints no review line at all.
  if (reviewed.length === 0) expect(node.querySelector("[data-print-summary-reviewed]")).toBeNull();
  // The summary is the layout's last child, so the print rules can leave the rest out.
  expect(node.parentElement?.classList.contains("calculator-layout")).toBe(true);
  expect(node.parentElement?.lastElementChild).toBe(node);
  expect(node.querySelector("[data-print-summary-url]")?.textContent).toBe(
    t("tools.printSummary.pageUrl", { url: toCanonicalUrl(toLocalizedPath(routeId, locale)) }),
  );
  expect(node.textContent).toContain(t("tools.printSummary.disclaimer"));
  expect(node.textContent).not.toContain("{{");
}

const sourceRows = (node: HTMLElement) =>
  rows(node.querySelector<HTMLElement>("[data-print-summary-sources]") ?? document.createElement("table"));

describe("annual IRS print summary", () => {
  it("lists one holder's inputs, the settlement, the sources and both dates", () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    const t = getTranslations("en");
    const node = summary("toolIrsAnnual");
    const example = computeIrsAnnual(IRS_ANNUAL_EXAMPLE);
    if (!example.ok) throw new Error("example");
    const money = (cents: number) => formatMoney("en", cents / 100, { decimals: 2 });

    expectFrame(node, "en", "toolIrsAnnual", [IRS_ANNUAL_TABLES_2026.reviewed]);
    expect(node.textContent).toContain(t("tools.irsAnnual.title"));
    expect(node.textContent).toContain(t("tools.printSummary.assumptionsTitle"));
    expectRow(node, "Whose return this is", "One person");
    expectRow(node, "Gross annual income", formatMoney("en", IRS_ANNUAL_EXAMPLE.grossAnnual, { decimals: 2 }));
    expectRow(node, "Rent paid", formatMoney("en", IRS_ANNUAL_EXAMPLE.rent, { decimals: 2 }));
    expectRow(node, "Dependants' ages", "9");
    expectRow(node, "Single-parent household", "No");
    expectRow(node, "IRS Jovem", "No");
    expectRow(node, "Taxable income", money(example.result.taxableIncomeCents));
    expectRow(node, "Estimated refund", money(Math.abs(example.result.balanceCents)));
    expect(sourceRows(node)).toEqual(irsAnnualSources(t).map(({ label, url }) => [label, url]));
  });

  it("compares both holders filing jointly and separately, in Portuguese", () => {
    render(<IrsAnnualCalculatorComp locale="pt" />);
    const t = getTranslations("pt");
    const k = (key: string) => t(`tools.irsAnnual.${key}`);
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(k("household.couple").slice(0, 12)) }));
    const node = summary("toolIrsAnnual");
    const couple = computeIrsAnnualCouple(IRS_ANNUAL_COUPLE_EXAMPLE);
    if (!couple.ok || !couple.comparison.joint) throw new Error("couple");
    const money = (cents: number) => formatMoney("pt", Math.abs(cents) / 100, { decimals: 2 });
    const [a, b] = IRS_ANNUAL_COUPLE_EXAMPLE.holders;

    expectFrame(node, "pt", "toolIrsAnnual", [IRS_ANNUAL_TABLES_2026.reviewed]);
    expectRow(node, "", k("couple.holderA"), k("couple.holderB"));
    expectRow(
      node,
      k("fields.grossAnnual"),
      formatMoney("pt", a.grossAnnual, { decimals: 2 }),
      formatMoney("pt", b.grossAnnual, { decimals: 2 }),
    );
    expectRow(node, k("couple.status"), k("couple.statuses.married"));
    expect(node.textContent).toContain(k("couple.separateTitle"));
    expect(node.textContent).toContain(k("couple.jointTitle"));
    expect(node.textContent).toContain(
      t("tools.irsAnnual.couple.cheaper.joint", { difference: money(couple.comparison.differenceCents ?? 0) }),
    );
    expectRow(node, k("result.totalTax"), money(couple.comparison.joint.taxCents));
    expectRow(node, k("result.totalTax"), money(couple.comparison.totals.separate.taxCents));
  });

  it("adds IRS Jovem's review date and sources when a holder elects it", () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Compare IRS Jovem" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /I meet the remaining eligibility conditions/ }));
    const node = summary("toolIrsAnnual");
    expectRow(node, "IRS Jovem", "Income year 1, age 25");
    const reviewedLine = node.querySelector("[data-print-summary-reviewed]")?.textContent ?? "";
    expect(reviewedLine).toContain("IRS rules");
    expect(reviewedLine).toContain(formatSummaryDate("en", "2026-12-02"));
    expect(sourceRows(node).map(([, url]) => url)).toContain(IRS_JOVEM_SOURCES.eligibility);
    // The IAS order is in both lists and prints once.
    const urls = sourceRows(node).map(([, url]) => url);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("leaves the summary out while the inputs are invalid, and never writes them to the URL", () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Gross annual income" }), { target: { value: "" } });
    expect(document.querySelector("[data-print-summary]")).toBeNull();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Gross annual income" }), { target: { value: "30000" } });
    expect(summary("toolIrsAnnual").textContent).toContain(formatMoney("en", 30_000, { decimals: 2 }));
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });
});

describe("cash at closing print summary", () => {
  it.each(["en", "pt"] as const)("lists the inputs, both bills, the sources and both review dates in %s", (locale) => {
    render(<PurchaseTaxesCalculatorComp locale={locale} />);
    const t = getTranslations(locale);
    const k = (key: string) => t(`tools.purchaseTaxes.${key}`);
    const node = summary("toolPurchaseTaxes");
    const calculation = computeHomePurchaseCash(HOME_PURCHASE_EXAMPLE);
    if (!calculation.ok) throw new Error("example");
    const money = (value: number) => formatMoney(locale, value, { decimals: 2 });

    expectFrame(node, locale, "toolPurchaseTaxes", [PURCHASE_TAXES_TABLES[HOME_PURCHASE_EXAMPLE.year].reviewedOn, HOME_PURCHASE_COSTS.reviewedOn]);
    expect(node.textContent).toContain(k("title"));
    expectRow(node, k("fields.price"), money(HOME_PURCHASE_EXAMPLE.price));
    expectRow(node, k("fields.downPayment"), money(HOME_PURCHASE_EXAMPLE.downPayment));
    expectRow(node, k("fields.region"), k("regions.mainland"));
    expectRow(node, k("fields.dossier"), money(HOME_PURCHASE_EXAMPLE.dossier));
    expect(node.textContent).toContain(k("result.financedTitle"));
    expectRow(node, k("result.total"), money(calculation.result.totalFinanced));
    expectRow(node, k("result.imt"), money(calculation.result.imt));
    expectRow(node, k("result.cashTotal"), money(calculation.result.totalCash));
    // The summary prints the sources of the year of the deed it was worked out for.
    expect(sourceRows(node)).toEqual(purchaseTaxesSources(t, [HOME_PURCHASE_EXAMPLE.year]).map(({ label, url }) => [label, url]));
  });

  it("drops the mortgage and the bank from a cash purchase", () => {
    render(<PurchaseTaxesCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Paying in cash, with no mortgage" }));
    const node = summary("toolPurchaseTaxes");
    expectRow(node, "Paying in cash, with no mortgage", "Yes");
    expect(node.textContent).not.toContain("With a mortgage: cash on the deed day");
    expect(node.textContent).not.toContain("Dossier commission");
    expect(node.textContent).toContain("Paying in cash");
  });
});

/** The rows of the summary table titled `caption`, as cells' text. */
const tableRows = (node: HTMLElement, caption: string) => {
  const table = Array.from(node.querySelectorAll("table")).find(
    (candidate) => candidate.querySelector("caption")?.textContent === caption,
  );
  if (!table) throw new Error(`no table titled ${caption}`);
  return rows(table);
};

describe("mortgage print summary", () => {
  it.each(["en", "pt"] as const)("lists the loan, the totals and a schedule by year, without sources, in %s", (locale) => {
    render(<MortgageCalculatorComp locale={locale} />);
    const t = getTranslations(locale);
    const k = (key: string) => t(`tools.mortgage.${key}`);
    const node = summary("toolMortgage");
    const calculation = computeMortgage(MORTGAGE_EXAMPLE);
    if (!calculation.ok) throw new Error("example");
    const { result } = calculation;
    const money = (value: number) => formatMoney(locale, value, { decimals: 2 });

    expectFrame(node, locale, "toolMortgage", []);
    expect(node.textContent).toContain(k("title"));
    expectRow(node, k("loanAmount"), money(MORTGAGE_EXAMPLE.loanAmount));
    expectRow(node, k("loanTerm"), `${MORTGAGE_EXAMPLE.termYears} ${k("years")}`);
    expectRow(node, k("interestRate"), formatPercent(locale, MORTGAGE_EXAMPLE.annualRate, { decimals: 2 }));
    expectRow(node, k("monthlyFees"), money(0));
    expectRow(node, k("totalInterest"), money(result.totalInterest));
    expectRow(node, k("totalPaid"), money(result.totalPaid));
    expectRow(node, k("monthlyPayment"), money(result.monthlyTotal));
    expect(node.textContent).toContain(t("tools.mortgage.resultNote", { payments: formatNumber(locale, 360) }));
    // Arithmetic only: nothing dated to review and no source to cite.
    expect(node.querySelector("[data-print-summary-sources]")).toBeNull();
    expect(node.textContent).not.toContain(t("tools.printSummary.sourcesTitle"));

    const schedule = tableRows(node, t("tools.printSummary.mortgage.scheduleTitle"));
    const s = (key: string) => t(`tools.mortgage.schedule.${key}`);
    // The header: the label column names the table for screen readers, then the value columns.
    expect(schedule[0]).toEqual([
      t("tools.printSummary.mortgage.scheduleTitle"),
      s("payments"),
      s("principal"),
      s("interest"),
      s("balance"),
    ]);
    // One row per year under the header, the first and the last as the page's schedule has them.
    expect(schedule).toHaveLength(1 + MORTGAGE_EXAMPLE.termYears);
    const [first] = result.years;
    const last = result.years[result.years.length - 1];
    expect(schedule[1]).toEqual([
      t("tools.mortgage.schedule.yearLabel", { year: "1" }),
      money(first.payment),
      money(first.principal),
      money(first.interest),
      money(first.balance),
    ]);
    expect(schedule.at(-1)).toEqual([
      t("tools.mortgage.schedule.yearLabel", { year: String(MORTGAGE_EXAMPLE.termYears) }),
      money(last.payment),
      money(last.principal),
      money(last.interest),
      money(0),
    ]);
  });

  it("adds the fees column and leaves the page's own schedule after the layout, for print to hide", () => {
    render(<MortgageCalculatorComp locale="en" />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Insurance and fees per month" }), {
      target: { value: "40" },
    });
    const node = summary("toolMortgage");
    expectRow(node, "Insurance and fees per month", "€40.00");
    expectRow(node, "Total insurance and fees", "€14,400.00");
    const schedule = tableRows(node, "Year by year");
    expect(schedule[0]).toContain("Insurance and fees");
    expect(schedule[1][4]).toBe("€480.00");
    // The on-screen schedule is the layout's next sibling: `.calculator-layout:has(> .print-summary) ~ *`.
    expect(node.parentElement?.nextElementSibling?.querySelector("#mortgage-schedule-title")).not.toBeNull();
  });

  it("leaves the summary out while an input is invalid", () => {
    render(<MortgageCalculatorComp locale="en" />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Loan amount" }), { target: { value: "" } });
    expect(document.querySelector("[data-print-summary]")).toBeNull();
  });
});

describe("rent update print summary", () => {
  it.each(["en", "pt"] as const)("lists the lease, the new rent, the sources and the coefficients' date in %s", (locale) => {
    render(<RentUpdateCalculatorComp locale={locale} />);
    const t = getTranslations(locale);
    const k = (key: string) => t(`tools.rentUpdate.${key}`);
    const node = summary("toolRentUpdate");
    const calculation = computeRentUpdate(RENT_UPDATE_EXAMPLE);
    if (!calculation.ok) throw new Error("example");
    const { result } = calculation;
    const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
    const values = { period: k("periodUnits.monthly"), year: "2027" };

    expectFrame(node, locale, "toolRentUpdate", [RENT_UPDATE_LIMITS_2026.reviewed]);
    expect(node.textContent).toContain(k("title"));
    expectRow(node, k("fields.rent"), formatMoney(locale, RENT_UPDATE_EXAMPLE.rent, { decimals: 2 }));
    expectRow(node, k("fields.periodicity"), k("periodicities.monthly"));
    expectRow(node, k("fields.mode"), k("modeOptions.single"));
    expectRow(node, k("fields.year"), "2027");
    expectRow(node, k("fields.tenant"), k("tenantOptions.individual"));
    expectRow(node, k("fields.pre1990"), t("tools.printSummary.yes"));
    expectRow(node, k("fields.vpt"), formatMoney(locale, RENT_UPDATE_EXAMPLE.vpt, { decimals: 2 }));
    expectRow(node, t("tools.rentUpdate.result.newRent", values), money(result.newRentCents));
    expectRow(node, t("tools.rentUpdate.result.coefficient", values), formatNumber(locale, 1.0256, 4));
    expectRow(node, k("result.annualCost"), money(result.annualCostCents));
    expectRow(node, k("result.act"), result.applied[0].act);
    expect(node.textContent).toContain(k("result.rounding"));
    expect(node.textContent).toContain(t("tools.rentUpdate.result.coverage", values));
    expect(sourceRows(node)).toEqual(rentUpdateSources(t).map(({ label, url }) => [label, url]));
  });

  it("lists each coefficient applied when catching up on years without an update", () => {
    render(<RentUpdateCalculatorComp locale="en" />);
    fireEvent.change(screen.getByLabelText("Year of the update"), { target: { value: "2026" } });
    fireEvent.change(screen.getByLabelText("Update"), { target: { value: "accumulated" } });
    fireEvent.change(screen.getByLabelText("Year of the last update"), { target: { value: "2023" } });
    const node = summary("toolRentUpdate");
    expectRow(node, "Year of the last update", "2023");
    expectRow(node, "Coefficients multiplied", "1.116971");
    const years = tableRows(node, "The coefficients you are applying");
    expect(years.map(([label]) => label.slice(0, 4))).toEqual(["2024", "2025", "2026"]);
    expect(years[0][1]).toBe("1.0694");
  });
});

describe("property tax print summary", () => {
  it.each(["en", "pt"] as const)("lists the property, the bill, the instalments, the sources and the review date in %s", (locale) => {
    render(<PropertyTaxCalculatorComp locale={locale} />);
    const t = getTranslations(locale);
    const k = (key: string) => t(`tools.propertyTax.${key}`);
    const node = summary("toolPropertyTax");
    const calculation = computePropertyTax(PROPERTY_TAX_EXAMPLE);
    if (!calculation.ok) throw new Error("example");
    const { result } = calculation;
    const money = (value: number) => formatMoney(locale, value, { decimals: 2 });

    expectFrame(node, locale, "toolPropertyTax", [PROPERTY_TAX_REVIEWED]);
    expect(node.textContent).toContain(k("title"));
    expectRow(node, k("fields.kind"), k("kinds.urban"));
    expectRow(node, k("fields.vpt"), money(PROPERTY_TAX_EXAMPLE.vpt));
    expectRow(node, k("fields.rate"), formatPercent(locale, PROPERTY_TAX_EXAMPLE.rate, { decimals: 2 }));
    expectRow(node, k("fields.dependants"), k("dependantsOptions.0"));
    expectRow(node, k("result.annualTax"), money(result.annualTax));
    expectRow(node, k("result.monthlyProvision"), money(result.monthlyProvision));
    const schedule = tableRows(node, k("result.scheduleTitle"));
    expect(schedule).toEqual(result.schedule.map((row) => [k(`months.${row.month}`), money(row.amount)]));
    expect(sourceRows(node)).toEqual(propertyTaxSources(t).map(({ label, url }) => [label, url]));
  });

  it("prints a rustic property's fixed rate and the IMI Familiar reduction it no longer has", () => {
    render(<PropertyTaxCalculatorComp locale="en" />);
    fireEvent.change(screen.getByLabelText("Property kind"), { target: { value: "rustic" } });
    const node = summary("toolPropertyTax");
    expectRow(node, "Property kind", "Rustic property");
    expect(rows(node).some(([label]) => label === "Municipal rate")).toBe(false);
    expect(node.textContent).toContain("0.8%");
  });
});

describe("net salary print summary", () => {
  it.each(["en", "pt"] as const)("lists the salary, the take-home pay, the sources and the tables' date in %s", (locale) => {
    render(<NetSalaryCalculatorComp locale={locale} />);
    const t = getTranslations(locale);
    const k = (key: string) => t(`tools.netSalary.${key}`);
    const node = summary("toolNetSalary");
    const calculation = computeNetSalary(NET_SALARY_EXAMPLE);
    if (!calculation.ok) throw new Error("example");
    const { result } = calculation;
    const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });

    expectFrame(node, locale, "toolNetSalary", [WITHHOLDING_TABLES_REVIEWED]);
    expect(node.textContent).toContain(k("title"));
    expectRow(node, k("fields.grossMonthly"), formatMoney(locale, NET_SALARY_EXAMPLE.grossMonthly, { decimals: 2 }));
    expectRow(node, k("fields.region"), k("regions.mainland"));
    expectRow(node, k("fields.status"), k("statuses.single"));
    expectRow(node, k("fields.allowances"), k("allowanceOptions.fourteen"));
    expectRow(node, t("tools.printSummary.netSalary.irsJovem"), t("tools.printSummary.no"));
    expectRow(node, k("fields.mealDaily"), formatMoney(locale, NET_SALARY_EXAMPLE.mealDaily, { decimals: 2 }));
    expectRow(node, k("fields.mealDays"), "22");
    expectRow(node, k("result.netMonthly"), money(result.monthly.netCents));
    expectRow(node, k("result.withholding"), `−${money(result.monthly.withholdingCents)}`);
    expectRow(node, k("result.annualNet"), money(result.annual.netCents));
    expect(node.textContent).toContain(k("result.notFinalTax"));
    expect(sourceRows(node)).toEqual(netSalarySources(t).map(({ label, url }) => [label, url]));
  });

  it("adds IRS Jovem's comparison, review date and sources when it is compared", () => {
    render(<NetSalaryCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Compare IRS Jovem" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /I meet the remaining eligibility conditions/ }));
    const node = summary("toolNetSalary");
    expectRow(node, "IRS Jovem", "Income year 1, age 25");
    const reviewedLine = node.querySelector("[data-print-summary-reviewed]")?.textContent ?? "";
    expect(reviewedLine).toContain(`${formatSummaryDate("en", WITHHOLDING_TABLES_REVIEWED)} (withholding tables)`);
    expect(reviewedLine).toContain(`${formatSummaryDate("en", IRS_JOVEM_2026.reviewed)} (IRS Jovem)`);
    expect(tableRows(node, "Monthly withholding comparison").map(([label]) => label)).toEqual([
      "Without IRS Jovem",
      "With IRS Jovem",
      "Difference (with − without)",
    ]);
    const urls = sourceRows(node).map(([, url]) => url);
    for (const { url } of irsJovemSources("payroll")) expect(urls).toContain(url);
  });
});

describe("savings certificates print summary", () => {
  it.each(["en", "pt"] as const)("lists the subscription, the yield, each year, the sources and the rate's date in %s", (locale) => {
    render(<SavingsCertificatesCalculatorComp locale={locale} />);
    const t = getTranslations(locale);
    const k = (key: string) => t(`tools.savingsCertificates.${key}`);
    const node = summary("toolSavingsCertificates");
    const calculation = computeSavingsCertificates(SAVINGS_CERTIFICATES_EXAMPLE);
    if (!calculation.ok) throw new Error("example");
    const { result } = calculation;
    const money = (value: number) => formatMoney(locale, value, { decimals: 2 });

    expectFrame(node, locale, "toolSavingsCertificates", [SAVINGS_CERTIFICATES_BASE_RATE.fetchedOn]);
    // The snapshot's date, with the month its rate applies to.
    expect(node.querySelector("[data-print-summary-reviewed]")?.textContent).toContain(
      t("tools.printSummary.savingsCertificates.reviewedRate", {
        month: formatSourceMonth(locale, SAVINGS_CERTIFICATES_BASE_RATE.month),
      }),
    );
    expect(node.textContent).toContain(k("title"));
    expectRow(node, k("fields.amount"), money(SAVINGS_CERTIFICATES_EXAMPLE.amount));
    expectRow(node, k("fields.years"), String(SAVINGS_CERTIFICATES_EXAMPLE.years));
    expectRow(node, k("fields.baseRate"), formatPercent(locale, SAVINGS_CERTIFICATES_EXAMPLE.baseRate, { decimals: 2 }));
    expectRow(node, k("result.finalValue"), money(result.finalValue));
    expectRow(node, k("result.netInterest"), money(result.netInterest));
    expectRow(node, k("result.irs"), `−${money(result.irs)}`);
    const years = tableRows(node, k("table.title"));
    expect(years).toHaveLength(1 + SAVINGS_CERTIFICATES_EXAMPLE.years);
    expect(years.at(-1)?.at(-1)).toBe(money(result.finalValue));
    expect(sourceRows(node)).toEqual(savingsCertificatesSources(t, locale).map(({ label, url }) => [label, url]));
  });
});
