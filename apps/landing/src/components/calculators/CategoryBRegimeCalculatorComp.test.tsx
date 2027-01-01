// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/simplified-regime-vs-organised-accounting-portugal",
}));

const { default: CategoryBRegimeCalculatorComp } = await import("./CategoryBRegimeCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

const eur = (value: number) =>
  new Intl.NumberFormat("en", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const text = (id: string) => document.getElementById(id)?.textContent;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });

it("leads with the cheaper regime and the yearly difference, the accountant left empty", () => {
  render(<CategoryBRegimeCalculatorComp locale="en" />);

  expect(field("Annual revenue, without VAT").value).toBe("30000");
  expect(field("Accountant's annual fee").value).toBe("");
  expect(text("categoryB-verdict")).toBe("The simplified regime costs less");
  // The income of 2027: 10 844,58 − 7 934,94.
  expect(screen.getByRole("button", { name: "2027" }).getAttribute("aria-pressed")).toBe("true");
  expect(text("categoryB-difference")).toBe(eur(2_909.64));
  expect(screen.getByText("No accountant's fee entered: organised accounting is shown without one.")).toBeTruthy();
  expect(text("categoryB-simplified-taxable")).toBe(eur(21_006));
  expect(text("categoryB-simplified-addBack")).toBe(eur(0));
  expect(text("categoryB-organised-addBack")).toBe("—");
  expect(text("categoryB-simplified-accountant")).toBe("—");
  expect(text("categoryB-simplified-total")).toBe(eur(7_934.94));
  expect(text("categoryB-organised-total")).toBe(eur(10_844.58));
  expect(text("categoryB-break-even")).toBe(`Organised accounting costs less from ${eur(8_996.95)} of expenses a year.`);
  // No help text under the fields: what a field means is in the guide.
  expect(document.querySelector('[id$="-help"]')).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("keeps the 2026 result when the income year is 2026", () => {
  render(<CategoryBRegimeCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("button", { name: "2026" }));
  // 10 963,92 − 7 991,57.
  expect(text("categoryB-difference")).toBe(eur(2_972.35));
  expect(text("categoryB-simplified-total")).toBe(eur(7_991.57));
  expect(text("categoryB-organised-total")).toBe(eur(10_963.92));
  expect(text("categoryB-break-even")).toBe(`Organised accounting costs less from ${eur(8_996.95)} of expenses a year.`);
});

it("adds the accountant to organised accounting and flips the verdict with high expenses", () => {
  render(<CategoryBRegimeCalculatorComp locale="en" />);
  type("Business expenses on e-fatura", "15000");
  type("Accountant's annual fee", "1200");
  expect(text("categoryB-verdict")).toBe("Organised accounting costs less");
  expect(text("categoryB-organised-accountant")).toBe(eur(1_200));
  expect(text("categoryB-organised-taxable")).toBe(eur(13_800));
  expect(screen.queryByText(/No accountant's fee entered/)).toBeNull();
  expect(pushGtmEvent).toHaveBeenCalledWith({
    event: "tool_used",
    tool: "category_b_regime",
    page_type: "tools/simplified-regime-vs-organised-accounting-portugal",
  });
});

it("asks about employment or pension income only in the first two years", () => {
  render(<CategoryBRegimeCalculatorComp locale="en" />);
  expect(screen.queryByLabelText("I also have employment or pension income this year")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "1st year" }));
  expect(screen.getByText("Start of activity: coefficient 0.375 instead of 0.75.")).toBeTruthy();
  expect(screen.getByText("First 12 months: no Social Security contributions.")).toBeTruthy();
  expect(text("categoryB-simplified-socialSecurity")).toBe(eur(0));
  expect(text("categoryB-simplified-taxable")).toBe(eur(11_250));
  fireEvent.click(screen.getByLabelText("I also have employment or pension income this year"));
  expect(screen.queryByText(/Start of activity/)).toBeNull();
  expect(text("categoryB-simplified-taxable")).toBe(eur(22_500));
});

it("shows the 15% rule's add-back for other services", () => {
  render(<CategoryBRegimeCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("button", { name: "Other services · 0.35" }));
  type("Annual revenue, without VAT", "40000");
  type("Business expenses on e-fatura", "0");
  // 6 000 − 4 743,03 = 1 256,97; 14 000 − 1 991,96 + 1 256,97.
  expect(text("categoryB-simplified-addBack")).toBe(eur(1_256.97));
  expect(text("categoryB-simplified-taxable")).toBe(eur(13_265.01));
});

it("notes the simplified regime's ceiling above 200,000 EUR", () => {
  render(<CategoryBRegimeCalculatorComp locale="en" />);
  type("Annual revenue, without VAT", "250000");
  expect(screen.getByText("Above €200,000 a year the simplified regime ends: see the guide.")).toBeTruthy();
});
