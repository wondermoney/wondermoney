// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  IRS_ANNUAL_COUPLE_EXAMPLE,
  IRS_ANNUAL_EXAMPLE,
  computeIrsAnnual,
  computeIrsAnnualCouple,
} from "@/lib/calculators/irsAnnual";
import { formatMoney } from "@/lib/numberFormat";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-annual-irs-calculator",
}));

const { default: IrsAnnualCalculatorComp } = await import("./IrsAnnualCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

const example = computeIrsAnnual(IRS_ANNUAL_EXAMPLE);
if (!example.ok) throw new Error("example");
const money = (cents: number) => formatMoney("en", Math.abs(cents) / 100, { decimals: 2 });

it("shows the example as a refund, validates, and tracks one edit with metadata only", () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  expect(screen.getByText("Estimated refund")).toBeTruthy();
  expect(screen.getByText(money(example.result.balanceCents), { selector: "#irsAnnual-balance" })).toBeTruthy();
  expect(screen.getByText(money(example.result.monthlyBalanceCents), { selector: "#irsAnnual-monthly" })).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  const gross = screen.getByRole("spinbutton", { name: "Gross annual income" });
  fireEvent.change(gross, { target: { value: "" } });
  expect(gross.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText(money(example.result.balanceCents), { selector: "#irsAnnual-balance" })).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.change(gross, { target: { value: "30000" } });
  const edited = computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, grossAnnual: 30_000 });
  if (!edited.ok) throw new Error("edited");
  expect(screen.getByText(money(edited.result.balanceCents), { selector: "#irsAnnual-balance" })).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "irs_annual", page_type: "tools/portugal-annual-irs-calculator",
  });
});

it("adds an age field per dependant and deducts them by age", () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  expect(screen.getByRole("spinbutton", { name: "Dependant 1's age" })).toBeTruthy();
  expect(screen.queryByRole("spinbutton", { name: "Dependant 2's age" })).toBeNull();

  fireEvent.change(screen.getByRole("spinbutton", { name: "Dependants" }), { target: { value: "2" } });
  const second = screen.getByRole("spinbutton", { name: "Dependant 2's age" });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Dependant 1's age" }), { target: { value: "2" } });
  fireEvent.change(second, { target: { value: "4" } });

  const withChildren = computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, dependantAges: [2, 4] });
  if (!withChildren.ok) throw new Error("children");
  // Ordering the ages oldest first, the 4-year-old is the first dependant and is worth 600 €, and
  // the 2-year-old comes second and adds the 300 € of art. 78.º-A, n.º 3, worth more than the 126 €
  // of n.º 2: 900 €, for 1 500 € in all. Typed the other way round the figure does not change.
  expect(withChildren.result.deductions.dependantsCents).toBe(150_000);
  expect(computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, dependantAges: [4, 2] })).toMatchObject({
    ok: true,
    result: { deductions: { dependantsCents: 150_000 } },
  });
  expect(screen.getByText(money(withChildren.result.balanceCents), { selector: "#irsAnnual-balance" })).toBeTruthy();
});

it("shows what is still to pay and the single-parent rate", () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  fireEvent.change(screen.getByRole("spinbutton", { name: "IRS withheld during the year" }), {
    target: { value: "0" },
  });
  expect(screen.getByText("IRS still to pay")).toBeTruthy();

  const alone = computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, withholding: 0, singleParent: true });
  const couple = computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, withholding: 0 });
  if (!alone.ok || !couple.ok) throw new Error("single parent");
  // 45 % of 8 000 € up to 335 € instead of 35 % up to 250 €.
  expect(alone.result.deductions.generalExpensesCents - couple.result.deductions.generalExpensesCents).toBe(8_500);

  fireEvent.click(screen.getByRole("checkbox", { name: /Single-parent household/ }));
  expect(screen.getByText(money(alone.result.balanceCents), { selector: "#irsAnnual-balance" })).toBeTruthy();
});

it("shows both outcomes for a couple and says which one to choose", async () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: /Two people/ }));

  const comparison = computeIrsAnnualCouple(IRS_ANNUAL_COUPLE_EXAMPLE);
  if (!comparison.ok || comparison.comparison.joint === null) throw new Error("couple");
  const { separate, joint, totals, differenceCents } = comparison.comparison;

  // The verdict is the answer, in money, and names the regime that costs less.
  expect(screen.getByText(`Filing together: you save ${money(Math.abs(differenceCents ?? 0))}`, { selector: "#irsAnnual-verdict" })).toBeTruthy();
  expect(screen.getByText("One joint return")).toBeTruthy();
  expect(screen.getByText("Two separate returns")).toBeTruthy();
  expect(screen.getByText(money(joint.balanceCents), { selector: "#irsAnnual-joint-balance" })).toBeTruthy();
  expect(screen.getByText(money(totals.separate.balanceCents), { selector: "#irsAnnual-separate-balance" })).toBeTruthy();
  // Each holder's own settlement, so a reader knows where the money lands.
  expect(screen.getByText(money(separate[0].balanceCents), { selector: "#irsAnnual-separate-a" })).toBeTruthy();
  expect(screen.getByText(money(separate[1].balanceCents), { selector: "#irsAnnual-separate-b" })).toBeTruthy();
  expect(screen.getByText(money(joint.taxCents), { selector: "#irsAnnual-joint-tax" })).toBeTruthy();
  expect(screen.getByText(money(totals.separate.taxCents), { selector: "#irsAnnual-separate-tax" })).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  // A second holder with no income is the case where filing together saves most, and one edit
  // still tracks the tool once, with metadata only.
  const without = computeIrsAnnualCouple({
    ...IRS_ANNUAL_COUPLE_EXAMPLE,
    holders: [IRS_ANNUAL_COUPLE_EXAMPLE.holders[0], { ...IRS_ANNUAL_COUPLE_EXAMPLE.holders[1], grossAnnual: 0 }],
  });
  if (!without.ok) throw new Error("without");
  // The two holders' fields share a label, so they are told apart by their order in the form.
  fireEvent.change(screen.getAllByRole("spinbutton", { name: "Gross annual income" })[1], { target: { value: "0" } });
  expect(screen.getByText(money(without.comparison.totals.joint?.balanceCents ?? 0), { selector: "#irsAnnual-joint-balance" })).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "irs_annual", page_type: "tools/portugal-annual-irs-calculator",
  });
});

it("says plainly when the year has no joint return", async () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: /Two people/ }));
  fireEvent.change(screen.getByRole("combobox", { name: "Situation on 31 December" }), { target: { value: "separated" } });

  expect(screen.getByText("No joint return this year", { selector: "#irsAnnual-verdict" })).toBeTruthy();
  expect(screen.queryByText("One joint return")).toBeNull();
  expect(screen.queryByText(money(1), { selector: "#irsAnnual-joint-balance" })).toBeNull();
  // The two returns of their own are still there.
  const comparison = computeIrsAnnualCouple({ ...IRS_ANNUAL_COUPLE_EXAMPLE, status: "separated" });
  if (!comparison.ok) throw new Error("separated");
  expect(screen.getByText(money(comparison.comparison.totals.separate.balanceCents), { selector: "#irsAnnual-separate-balance" })).toBeTruthy();
});

it("keeps the single-holder form as the default", () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /One person/ }).checked).toBe(true);
  expect(screen.getByRole("spinbutton", { name: "Gross annual income" })).toBeTruthy();
  expect(screen.queryByText("One joint return")).toBeNull();
  expect(example.ok && screen.getByText(money(example.result.balanceCents), { selector: "#irsAnnual-balance" })).toBeTruthy();
});

it("compares annual IRS Jovem with actual withholding unchanged, independently for each holder", () => {
  render(<IrsAnnualCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare IRS Jovem" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /I meet the remaining eligibility conditions/ }));
  expect(screen.getByText("€0.00", { selector: "#irsAnnual-young-single-with" })).toBeTruthy();
  expect(screen.getByText(money(235438), { selector: "#irsAnnual-balance" })).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: /Two people/ }));
  fireEvent.click(screen.getAllByRole("checkbox", { name: "Compare IRS Jovem" })[0]);
  fireEvent.click(screen.getByRole("checkbox", { name: /I meet the remaining eligibility conditions/ }));
  expect(screen.getAllByText("Without IRS Jovem")).toHaveLength(2);
  expect(screen.getByText("Annual IRS · joint return")).toBeTruthy();
  expect(screen.getAllByRole("checkbox", { name: "Compare IRS Jovem" })).toHaveLength(2);
});
