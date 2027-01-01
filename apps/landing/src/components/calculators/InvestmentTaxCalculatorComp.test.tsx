// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  INVESTMENT_TAX_EXAMPLE,
  computeInvestmentTax,
  type InvestmentTaxInput,
} from "@/lib/calculators/investmentTax";
import { formatMoney } from "@/lib/numberFormat";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-shares-etf-capital-gains-calculator",
}));

const { default: InvestmentTaxCalculatorComp } = await import("./InvestmentTaxCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

const calculation = (patch: Partial<InvestmentTaxInput> = {}) => {
  const result = computeInvestmentTax({ ...INVESTMENT_TAX_EXAMPLE, ...patch });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.result;
};

const example = calculation();
const money = (value: number) => formatMoney("en", value, { decimals: 2 });

it("shows the example sale by sale and tracks one edit with metadata only", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  expect(screen.getByText(money(example.setAside), { selector: "#investmentTax-setAside" })).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  // The example has four sales, each with its own holding period.
  const first = screen.getByRole("group", { name: "Sale 1" });
  expect(screen.getByRole("group", { name: "Sale 4" })).toBeTruthy();
  expect(within(first).getByRole("combobox", { name: "Asset" })).toBeTruthy();

  // Raising the first sale's value raises the tax to set aside.
  fireEvent.change(within(first).getByRole("spinbutton", { name: "Sale value" }), {
    target: { value: "8000" },
  });
  const raised = calculation({
    operations: INVESTMENT_TAX_EXAMPLE.operations.map((operation, index) =>
      index === 0 ? { ...operation, realisation: 8_000 } : operation,
    ),
  });
  expect(screen.getByText(money(raised.setAside), { selector: "#investmentTax-setAside" })).toBeTruthy();

  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used",
    tool: "investment_tax",
    page_type: "tools/portugal-shares-etf-capital-gains-calculator",
  });
});

it("removes a sale and adds an empty one", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  fireEvent.click(within(screen.getByRole("group", { name: "Sale 4" })).getByRole("button", { name: "Remove" }));
  expect(screen.queryByRole("group", { name: "Sale 4" })).toBeNull();

  const removed = calculation({
    operations: INVESTMENT_TAX_EXAMPLE.operations.slice(0, 3),
  });
  expect(screen.getByText(money(removed.setAside), { selector: "#investmentTax-setAside" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Add a sale" }));
  expect(screen.getByRole("group", { name: "Sale 4" })).toBeTruthy();
});

it("marks the amount to set aside and says nothing is withheld", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  expect(screen.getAllByText(/Tax to set aside/).length).toBeGreaterThan(0);
  expect(screen.getByText(/Nothing is withheld on these sales/)).toBeTruthy();
  expect(screen.getByText(/Anexo G, quadro 9/)).toBeTruthy();
});

it("sends the sale to Anexo J when the broker is abroad", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: "Foreign broker" }));
  expect(screen.getByText(/Anexo J, quadro 9.2A/)).toBeTruthy();
});

it("warns that the law makes the short-held balance compulsory", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  expect(screen.queryByText(/compulsorily aggregated/)).toBeNull();

  fireEvent.change(screen.getByRole("spinbutton", { name: "Other annual taxable income" }), {
    target: { value: "90000" },
  });
  // The example already sells one lot held under 365 days, so only the income has to change.
  const compulsory = calculation({ otherIncome: 90_000 });
  expect(compulsory.compulsory.applies).toBe(true);
  expect(screen.getByText(/compulsorily aggregated/)).toBeTruthy();
  expect(
    screen.getByText(money(compulsory.setAside), { selector: "#investmentTax-setAside" }),
  ).toBeTruthy();
});

it("refuses a negative amount and an empty year", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  const first = screen.getByRole("group", { name: "Sale 1" });
  const expenses = within(first).getByRole("spinbutton", { name: "Sale costs" });
  fireEvent.change(expenses, { target: { value: "-10" } });
  expect(expenses.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Enter a positive amount.")).toBeTruthy();
  expect(screen.queryByText(money(example.setAside), { selector: "#investmentTax-setAside" })).toBeNull();

  for (const number of [4, 3, 2, 1]) {
    const sale = screen.queryByRole("group", { name: `Sale ${number}` });
    if (sale) fireEvent.click(within(sale).getByRole("button", { name: "Remove" }));
  }
  expect(screen.getByText("Add at least one sale to see the estimate.")).toBeTruthy();
});

/** Import a one-sale report, classify its lot as an ETF bought on 1 January 2025 and confirm it. */
async function reviewReport(date: string, transactionKey = 10) {
  const file = new File([], "sales.json", { type: "application/json" });
  Object.assign(file, { text: async () => JSON.stringify({
    format: "wondermoney-portfolio-tax-review", version: 1, year: Number(date.slice(0, 4)), reportCurrency: "EUR",
    sales: [{ transactionKey, portfolioKey: 2, symbol: "EXAMPLE", portfolioName: "Investments",
      date, holdingPeriodStart: "2025-01-01", quantity: 2,
      costBasis: 400, proceeds: 595, currencyCode: "EUR", feeConversionIncomplete: false }],
  }) });
  await act(async () => fireEvent.change(screen.getByLabelText("Choose the portfolio tax-review file"), { target: { files: [file] } }));
  const review = screen.getByRole("group", { name: "Review row 1 · EXAMPLE" });
  fireEvent.change(within(review).getByRole("combobox", { name: "Asset" }), { target: { value: "etf" } });
  fireEvent.change(within(review).getByLabelText("Acquisition date of this lot"), { target: { value: "2025-01-01" } });
  fireEvent.click(within(review).getByRole("checkbox", { name: /I verified/ }));
  return screen.getByRole("button", { name: "Use reviewed rows in the estimate" });
}
const yearChecked = (year: string) => (screen.getByRole("radio", { name: year }) as HTMLInputElement).checked;

it.each([
  ["2026-03-10", 433, 2026],
  ["2027-01-02", 731, 2027],
] as const)("replaces the example with the reviewed lots of %s and takes the report's year", async (soldOn, days, year) => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  expect(yearChecked("2027")).toBe(true);
  const apply = await reviewReport(soldOn);
  expect(screen.getByText(money(example.setAside), { selector: "#investmentTax-setAside" })).toBeTruthy();
  fireEvent.click(apply);
  const expected = calculation({ year, operations: [{ asset: "etf", acquiredOn: "2025-01-01", soldOn,
    days, acquisition: 400, realisation: 595, expenses: 0 }] });
  expect(yearChecked(String(year))).toBe(true);
  expect(screen.getByText(money(expected.setAside), { selector: "#investmentTax-setAside" })).toBeTruthy();
  expect(screen.queryByRole("group", { name: "Sale 2" })).toBeNull();
  expect(screen.getByText(`2025-01-01 → ${soldOn} · ${days} days`)).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({ event: "tool_used", tool: "investment_tax", page_type: "tools/portugal-shares-etf-capital-gains-calculator" });
});

it("never mixes two years: it says so when a report is appended or the year is changed", async () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  fireEvent.click(await reviewReport("2026-12-31"));
  expect(yearChecked("2026")).toBe(true);

  // A 2027 report can't be added to the 2026 sales, only replace them.
  const apply = (await reviewReport("2027-01-01", 11)) as HTMLButtonElement;
  fireEvent.click(screen.getByRole("checkbox", { name: /Replace the current sales/ }));
  expect(screen.getByText(/sales from 2027 and the estimate is for 2026/)).toBeTruthy();
  expect(apply.disabled).toBe(true);
  // A date typed outside the report's year is named too.
  fireEvent.change(screen.getByLabelText("Sale date"), { target: { value: "2026-12-31" } });
  expect(screen.getByText("This report is for 2027. Enter a sale date in that year.")).toBeTruthy();

  // Moving the imported 2026 sale to 2027 stops the estimate and names the sale.
  fireEvent.click(screen.getByRole("radio", { name: "2027" }));
  expect(screen.getByText("This sale is from another year. Choose that year above, or remove it.")).toBeTruthy();
  expect(document.getElementById("investmentTax-setAside")).toBeNull();
});

it("keeps the 2026 estimate when 2026 is chosen", () => {
  render(<InvestmentTaxCalculatorComp locale="en" />);
  expect(screen.getByText(money(203.02), { selector: "#investmentTax-setAside" })).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(screen.getByText(money(229.86), { selector: "#investmentTax-setAside" })).toBeTruthy();
  expect(screen.getByText(/^Declare it in .* of the return for 2026\.$/)).toBeTruthy();
});

it("shows every figure of a sale in the short list as well as in the table", () => {
  const { container } = render(<InvestmentTaxCalculatorComp locale="en" />);
  const table = container.querySelector("table")!;
  // The container query shows one or the other, by the width of the panel.
  const list = table.parentElement!.previousElementSibling!;
  expect(list.className).toContain("@xl:hidden");
  expect(table.parentElement!.className).toContain("hidden");

  const items = within(list as HTMLElement).getAllByRole("listitem");
  expect(items).toHaveLength(example.operations.length);
  example.operations.forEach((operation, index) => {
    const figures = [operation.gain, operation.excluded, operation.taxed].map(money);
    expect([...items[index].querySelectorAll("dd")].map((cell) => cell.textContent)).toEqual(figures);
    const row = table.querySelectorAll("tbody tr")[index];
    expect([...row.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual(figures);
    expect(items[index].querySelector("p")!.textContent).toBe(row.querySelector("th")!.textContent);
  });
});
