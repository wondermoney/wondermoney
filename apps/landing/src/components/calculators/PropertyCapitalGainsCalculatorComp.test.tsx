// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CAPITAL_GAINS_EXAMPLE, CAPITAL_GAINS_LIMITS, computeCapitalGains } from "@/lib/calculators/propertyCapitalGains";
import { formatMoney } from "@/lib/numberFormat";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-property-capital-gains-calculator",
}));

const { default: PropertyCapitalGainsCalculatorComp } = await import("./PropertyCapitalGainsCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

const example = computeCapitalGains(CAPITAL_GAINS_EXAMPLE);
if (!example.ok) throw new Error("example");
const money = (value: number) => formatMoney("en", value, { decimals: 2 });

it("shows the example, validates, shows the checklist and tracks one edit with metadata only", () => {
  render(<PropertyCapitalGainsCalculatorComp locale="en" />);
  expect(screen.getByText(money(example.result.extraTax), { selector: "#capitalGains-extraTax" })).toBeTruthy();
  expect(screen.queryByText("Conditions to check for the reinvestment exclusion")).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  const sale = screen.getByRole("spinbutton", { name: "Sale value" });
  fireEvent.change(sale, { target: { value: "" } });
  expect(sale.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText(money(example.result.extraTax), { selector: "#capitalGains-extraTax" })).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.change(sale, { target: { value: "100000" } });
  expect(screen.getByText("The sale ended in a loss, so no gain is added to your income.")).toBeTruthy();
  expect(screen.getByText("€0.00", { selector: "#capitalGains-extraTax" })).toBeTruthy();

  fireEvent.click(screen.getByRole("checkbox", { name: /permanent home/ }));
  expect(screen.getByText("Conditions to check for the reinvestment exclusion")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "property_capital_gains", page_type: "tools/portugal-property-capital-gains-calculator",
  });
});

it("uses the tax value (VPT) for the gain when it is above the price (art. 44(2) CIRS)", () => {
  render(<PropertyCapitalGainsCalculatorComp locale="en" />);
  const vpt = screen.getByRole("spinbutton", { name: /Tax value \(VPT\)/ });
  expect((vpt as HTMLInputElement).value).toBe("");
  expect(screen.queryByText("Sale value used for the gain")).toBeNull();

  fireEvent.change(vpt, { target: { value: "350000" } });
  const withVpt = computeCapitalGains({ ...CAPITAL_GAINS_EXAMPLE, taxValue: 350_000 });
  if (!withVpt.ok) throw new Error("vpt");
  expect(screen.getByText(money(withVpt.result.extraTax), { selector: "#capitalGains-extraTax" })).toBeTruthy();
  expect(screen.getByText("Sale value used for the gain")).toBeTruthy();
  expect(screen.getByText(/higher than the price, so the gain is calculated on it/)).toBeTruthy();

  fireEvent.change(vpt, { target: { value: "200000" } });
  expect(screen.getByText(money(example.result.extraTax), { selector: "#capitalGains-extraTax" })).toBeTruthy();
  expect(screen.queryByText("Sale value used for the gain")).toBeNull();
});

it("reads a Portuguese amount however its thousands are written, and writes its own as in Portugal", () => {
  render(<PropertyCapitalGainsCalculatorComp locale="pt" />);
  const sale = screen.getAllByRole("spinbutton")[0];
  const result = () => document.getElementById("capitalGains-extraTax")?.textContent;
  const type = (value: string) => fireEvent.change(sale, { target: { value } });

  type("251234.5");
  const expected = result();
  expect(expected).toMatch(/€/);
  for (const typed of ["251.234,5", "251 234,5", "251\u00a0234,50", "251234,5"]) {
    type("1");
    expect(result()).not.toBe(expected);
    type(typed);
    expect(result()).toBe(expected);
  }

  type("99999999999");
  const limit = formatMoney("pt", CAPITAL_GAINS_LIMITS.amount).replace("€", "").trim();
  expect(sale.getAttribute("aria-invalid")).toBe("true");
  expect(document.body.textContent).toContain(limit);
  expect(document.body.textContent).not.toMatch(/\d\.\d{3}/);
});

it("names the year of the coefficients next to a 2027 result, and not for a 2026 sale", () => {
  render(<PropertyCapitalGainsCalculatorComp locale="en" />);
  const note = () => document.getElementById("capitalGains-coefficientNote")?.textContent;
  expect(note()).toContain("The 2027 coefficients haven't been published yet");
  expect(note()).toContain("Portaria n.º 457/2026/1");
  expect(note()).toContain("the result may change");

  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  const sale2026 = computeCapitalGains({ ...CAPITAL_GAINS_EXAMPLE, saleYear: 2026 });
  if (!sale2026.ok) throw new Error("2026");
  expect(note()).toBeUndefined();
  expect(screen.getByText(money(sale2026.result.extraTax), { selector: "#capitalGains-extraTax" })).toBeTruthy();
  expect(screen.queryByText("New rules for sales in 2027")).toBeNull();
});

it("applies the 2027 rules and lists their conditions", () => {
  render(<PropertyCapitalGainsCalculatorComp locale="en" />);
  const tax = () => document.getElementById("capitalGains-extraTax")?.textContent;
  const note = () => document.getElementById("capitalGains-reliefNote")?.textContent;
  fireEvent.click(screen.getByRole("radio", { name: /permanent home of the buyer/ }));
  expect(tax()).toBe("€0.00");
  expect(note()).toContain("up to €300,000, the gain is exempt");
  expect(screen.getByText(/for at least five years/)).toBeTruthy();

  const sale = screen.getByRole("spinbutton", { name: "Sale value" });
  fireEvent.change(sale, { target: { value: "500000" } });
  expect(note()).toContain("above €300,000 and up to €500,000, only 25% of the gain counts");
  expect(screen.getByText("Added to your income (25%)")).toBeTruthy();
  fireEvent.change(sale, { target: { value: "500001" } });
  expect(note()).toBe("The sale value is above €500,000, so this rule doesn't apply.");

  // The own permanent home has its own rule, so the new ones aren't offered.
  fireEvent.click(screen.getByRole("checkbox", { name: /permanent home/ }));
  expect(screen.queryByText("New rules for sales in 2027")).toBeNull();
  expect(note()).toBeUndefined();
});

it("says next to the result that a part payment on a home loan isn't calculated", () => {
  render(<PropertyCapitalGainsCalculatorComp locale="en" />);
  const note = () => document.getElementById("capitalGains-reliefNote")?.textContent;
  fireEvent.click(screen.getByRole("radio", { name: /repay the loan on a permanent home/ }));
  expect(note()).toContain("€50,000.00 of the gain is exempt");
  expect(screen.getByText("Exempt gain")).toBeTruthy();

  fireEvent.click(screen.getByRole("radio", { name: "Only part of it" }));
  expect(note()).toContain("We don't calculate the exemption when only part");
  expect(note()).toContain("The IRS above includes no exemption");
  expect(screen.queryByText("Exempt gain")).toBeNull();
  expect(screen.getByText(money(example.result.extraTax), { selector: "#capitalGains-extraTax" })).toBeTruthy();
});
