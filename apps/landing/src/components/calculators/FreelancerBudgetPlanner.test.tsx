// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";
import { SUPPORTED_LANGS, toLocalizedPath } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { formatMoney } from "@/lib/numberFormat";
import { resolveLearnGuide } from "@/lib/relatedContentTools";
import { computeFreelancerBudget, FREELANCER_BUDGET_EXAMPLE } from "@/lib/calculators/freelancerBudget";
import FreelancerBudgetPlanner from "./FreelancerBudgetPlanner";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/household-budget-calculator",
}));
vi.mock("./BudgetSankey", () => ({ default: () => <div /> }));
const { default: HouseholdBudgetCalculator } = await import("./HouseholdBudgetCalculatorComp");

afterEach(() => { cleanup(); pushGtmEvent.mockClear(); });

const text = (id: string) => document.getElementById(id)?.textContent;

it.each(SUPPORTED_LANGS)("leads with the monthly set-aside and shows the year in %s", (locale) => {
  const t = getTranslations(locale);
  const label = (key: string) => t(`tools.householdBudget.freelancer.${key}`);
  render(<ReactTranslationsProvider locale={locale}><FreelancerBudgetPlanner onUseMonth={vi.fn()} onEdit={vi.fn()} /></ReactTranslationsProvider>);
  expect(screen.getByRole("heading", { name: label("heading") })).toBeTruthy();
  const result = computeFreelancerBudget(FREELANCER_BUDGET_EXAMPLE);
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  // €24,000 a year is above the €15,000 opt-out limit: clients withhold 23% and the reserve is empty.
  expect(result.withholding).toBe("full");
  expect(text("freelancer-setAside")).toBe(money(299.6));
  expect(text("freelancer-socialSecurity")).toBe(money(result.socialSecurity));
  expect(text("freelancer-irs")).toBe(money(2499.49));
  expect(text("freelancer-settlement")).toBe(money(3020.51));
  expect(screen.getByText(t("tools.householdBudget.freelancer.refund", { year: 2028 }))).toBeTruthy();
  expect(text("freelancer-openingBuffer")).toBe(money(2525.6));
  expect(text("freelancer-balance")).toBe(money(result.balance));
  expect((screen.getByRole("radio", { name: label("withholdings.full") }) as HTMLInputElement).checked).toBe(true);
  // The 23% may change in 2027: the page says it doesn't know the new rules yet.
  expect(text("freelancer-withholding-note")).toBe(label("withholdingNote"));
  // The headline is the first figure in the section.
  expect(document.querySelector("#freelancer-budget dd")?.id).toBe("freelancer-setAside");
  expect(document.querySelectorAll("#freelancer-budget tbody tr")).toHaveLength(12);
  expect(screen.getByRole("link", { name: label("recibosLink") }).getAttribute("href")).toBe(toLocalizedPath("toolRecibosVerdes", locale));
  const guide = resolveLearnGuide("freelancerBudget", locale);
  expect(screen.queryByRole("link", { name: label("guideLink") })?.getAttribute("href") ?? null).toBe(guide?.href ?? null);
  const section = document.querySelector("#freelancer-budget")?.textContent ?? "";
  expect(section).not.toContain("tools.householdBudget.freelancer.");
  expect(section).not.toMatch(/\{\{?[a-z]+\}?\}/);
});

it("recomputes on the withholding, the exemption, the coefficient and the quarterly prefill, then resets", () => {
  render(<ReactTranslationsProvider locale="en"><FreelancerBudgetPlanner onUseMonth={vi.fn()} onEdit={vi.fn()} /></ReactTranslationsProvider>);
  const money = (value: number) => formatMoney("en", value, { decimals: 2 });
  // No withholding: the whole estimate is reserved, and the settlement line goes.
  fireEvent.click(screen.getByRole("radio", { name: "None" }));
  expect(text("freelancer-setAside")).toBe(money(507.89));
  expect(text("freelancer-openingBuffer")).toBe(money(907.89));
  expect(document.getElementById("freelancer-settlement")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "First 12 months of activity (no Social Security)" }));
  expect(text("freelancer-setAside")).toBe(money(228.91));
  expect(text("freelancer-socialSecurity")).toBe(money(0));
  fireEvent.click(screen.getByRole("radio", { name: "Other services (0.35)" }));
  expect(text("freelancer-irs")).toBe(money(1024.8));
  // 11.5% of €24,000 is €2,760, more than the €1,024.80 estimate.
  fireEvent.click(screen.getByRole("radio", { name: "11.5%" }));
  expect(text("freelancer-settlement")).toBe(money(1735.2));
  fireEvent.click(screen.getByRole("button", { name: "Restore freelancer example" }));
  expect(text("freelancer-setAside")).toBe(money(299.6));
  expect((screen.getByRole("radio", { name: "23%" }) as HTMLInputElement).checked).toBe(true);
  // One quarterly figure fills all twelve months and the quarter before the year.
  fireEvent.change(screen.getByRole("spinbutton", { name: "Receipts per quarter" }), { target: { value: "9000" } });
  fireEvent.click(screen.getByRole("button", { name: "Fill the 12 months" }));
  expect((screen.getByRole("spinbutton", { name: "Jan" }) as HTMLInputElement).value).toMatch(/^3,?000$/);
  expect((screen.getByRole("spinbutton", { name: "Oct–Dec 2026" }) as HTMLInputElement).value).toMatch(/^9,?000$/);
  expect(within(document.getElementById("freelancer-row-1")!).getAllByText(money(449.4)).length).toBe(1);
  expect(text("freelancer-openingBuffer")).toBe(money(0));
});

it("keeps the 2026 plan when the year is 2026", () => {
  render(<ReactTranslationsProvider locale="en"><FreelancerBudgetPlanner onUseMonth={vi.fn()} onEdit={vi.fn()} /></ReactTranslationsProvider>);
  const money = (value: number) => formatMoney("en", value, { decimals: 2 });
  expect(screen.getByText("An estimate on the 2027 rules, not your IRS assessment.", { exact: false })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Lei n.º 71-D/2026" })).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(text("freelancer-irs")).toBe(money(2536.05));
  expect(text("freelancer-settlement")).toBe(money(2983.95));
  expect(screen.getByText("Expected IRS refund in 2027")).toBeTruthy();
  expect(screen.getByRole("spinbutton", { name: "Oct–Dec 2025" })).toBeTruthy();
  expect(screen.getByText("An estimate on the 2026 rules, not your IRS assessment.", { exact: false })).toBeTruthy();
  expect(document.getElementById("freelancer-withholding-note")).toBeNull();
  expect(screen.queryByRole("link", { name: "Lei n.º 71-D/2026" })).toBeNull();
});

it("follows the €15,000 opt-out limit and the activity until a withholding is chosen", () => {
  render(<ReactTranslationsProvider locale="en"><FreelancerBudgetPlanner onUseMonth={vi.fn()} onEdit={vi.fn()} /></ReactTranslationsProvider>);
  const money = (value: number) => formatMoney("en", value, { decimals: 2 });
  const checked = (name: string) => (screen.getByRole("radio", { name }) as HTMLInputElement).checked;
  fireEvent.click(screen.getByRole("radio", { name: "Other services (0.35)" }));
  expect(checked("11.5%")).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Art. 151 profession (0.75)" }));
  expect(checked("23%")).toBe(true);
  // €12,000 a year: below the limit, so no withholding.
  fireEvent.change(screen.getByRole("spinbutton", { name: "Receipts per quarter" }), { target: { value: "3000" } });
  fireEvent.click(screen.getByRole("button", { name: "Fill the 12 months" }));
  expect(checked("None")).toBe(true);
  expect(document.getElementById("freelancer-settlement")).toBeNull();
  // A choice made stands whatever the receipts.
  fireEvent.click(screen.getByRole("radio", { name: "23%" }));
  fireEvent.click(screen.getByRole("button", { name: "Fill the 12 months" }));
  expect(checked("23%")).toBe(true);
  // 23% of €12,000 is €2,760 against a smaller estimate: a refund line for 2028.
  const result = computeFreelancerBudget({ ...FREELANCER_BUDGET_EXAMPLE, receipts: Array(12).fill(1000), previousQuarter: 3000, withholding: "full" });
  expect(result.settlement).toBeGreaterThan(0);
  expect(screen.getByText("Expected IRS refund in 2028")).toBeTruthy();
  expect(text("freelancer-settlement")).toBe(money(result.settlement));
});

it("loads a month into the household budget with its contributions as expenses and tracks one event", () => {
  render(<HouseholdBudgetCalculator locale="en" />);
  expect(screen.getByRole("link", { name: "Freelancer budget" }).getAttribute("href")).toBe("#freelancer-budget");
  fireEvent.click(screen.getByRole("button", { name: "Use January in the monthly budget" }));
  expect(screen.getByDisplayValue("Freelance receipts")).toBeTruthy();
  expect(screen.getByDisplayValue("Social Security")).toBeTruthy();
  expect(screen.getByDisplayValue("IRS withheld")).toBeTruthy();
  expect(screen.getByDisplayValue("IRS reserve")).toBeTruthy();
  expect(screen.getByText("The monthly budget above now holds January.")).toBeTruthy();
  const monthlyTable = screen.getAllByRole("table").find((table) => !table.closest("#freelancer-budget") && !table.closest("#baby-budget"));
  // January: €1,000 in, €299.60 + €230 withheld + €1,400 out, a €929.60 deficit.
  expect(within(monthlyTable!).getAllByText(/929[.,]60/).length).toBeGreaterThan(0);
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "household_budget", page_type: "tools/household-budget-calculator",
  });
});
