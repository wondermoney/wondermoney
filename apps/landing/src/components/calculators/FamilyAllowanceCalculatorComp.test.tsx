// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-family-allowance-calculator",
}));

const { default: FamilyAllowanceCalculatorComp } = await import("./FamilyAllowanceCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

/** Renders the calculator and picks 2026: the figures below are that year's. */
function render2026() {
  render(<FamilyAllowanceCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
}

it("starts in 2027, on the 2026 incomes, and goes back to 2026's figures", () => {
  render(<FamilyAllowanceCalculatorComp locale="en" />);

  // 7 000 is band 2: 77,30 for the eldest and 166,32 + 59,31 for the younger one.
  expect((screen.getByRole("radio", { name: "2027" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByRole("spinbutton", { name: "Household income for 2026" })).toBeTruthy();
  expect(screen.getByText("€302.93")).toBeTruthy();
  expect(screen.getByText("€3,635.16")).toBeTruthy();
  expect((screen.getByRole("radio", { name: "First request" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText(/Band 1 runs up to €3,759\.91 .* band 4 up to €18,799\.55/)).toBeTruthy();
  expect(screen.getByText(/Monthly amounts for 2027, on the 2026 incomes and that year's IAS \(€537\.13\)/)).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(screen.getByRole("spinbutton", { name: "Household income for 2025" })).toBeTruthy();
  expect(screen.getByText("€294.42")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledOnce();
});

it("counts the incomes of two years before, and their IAS, for a family that already receives it", () => {
  render(<FamilyAllowanceCalculatorComp locale="en" />);

  // 22 200 over three is 7 400: band 2 on the 2026 incomes, and band 3 on the 2025 ones, whose IAS is lower.
  fireEvent.change(screen.getByRole("spinbutton", { name: "Household income for 2026" }), { target: { value: "22200" } });
  expect(screen.getByText("Band 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "Already received it before 2027" }));

  const income = screen.getByRole("spinbutton", { name: "Household income for 2025" }) as HTMLInputElement;
  expect(income.value).toBe("22200");
  expect(screen.getByText("Band 3")).toBeTruthy();
  expect(screen.getByText("€247.73")).toBeTruthy();
  expect(screen.getByText(/Band 1 runs up to €3,657\.50 .* band 4 up to €18,287\.50/)).toBeTruthy();
  expect(screen.getByText(/Monthly amounts for 2027, on the 2025 incomes and that year's IAS \(€522\.50\)/)).toBeTruthy();

  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(screen.getByRole("radio", { name: "Already received it before 2026" })).toBeTruthy();
  expect(screen.getByRole("spinbutton", { name: "Household income for 2024" })).toBeTruthy();
  expect(screen.getByText(/on the 2024 incomes and that year's IAS \(€509\.26\)/)).toBeTruthy();
});

it("shows the example's band, children and totals", () => {
  render2026();

  // 21 000 over two children plus one is 7 000, which is band 2: 75,13 for the eldest and
  // 161,65 + 57,64 for the younger one.
  expect(screen.getByText("€294.42")).toBeTruthy();
  expect(screen.getByText("Band 2")).toBeTruthy();
  expect(screen.getByText("€7,000.00")).toBeTruthy();
  expect(screen.getByText("€3,533.04")).toBeTruthy();
  expect(screen.getByText("€75.13")).toBeTruthy();
  expect(screen.getByText("€219.29")).toBeTruthy();
  expect(screen.getByText("Includes €57.64 for being the second child or a later one.")).toBeTruthy();
});

it("asks for an income and hides the estimate while it is missing", () => {
  render(<FamilyAllowanceCalculatorComp locale="en" />);
  const income = screen.getByRole("spinbutton", { name: "Household income for 2026" });

  fireEvent.change(income, { target: { value: "" } });
  expect(income.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText("€302.93")).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  // 24 000 over three is 8 000, band 3: the younger child takes 135,89 + 55,92 and the eldest 55,92.
  fireEvent.change(income, { target: { value: "24000" } });
  expect(screen.getByText("€247.73")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used",
    tool: "family_allowance",
    page_type: "tools/portugal-family-allowance-calculator",
  });
});

it("adds 50% for a single-parent household", () => {
  render2026();

  fireEvent.click(screen.getByLabelText("One adult is responsible for the children"));
  // 75,13 becomes 112,70 and 219,29 becomes 328,94, so the month is 441,64.
  expect(screen.getByText("€112.70")).toBeTruthy();
  expect(screen.getByText("€328.94")).toBeTruthy();
  expect(screen.getByText("€441.64")).toBeTruthy();
  expect(screen.getByText("Includes €109.65 of the single-parent increase.")).toBeTruthy();
});

it("moves the household to another band when the income changes", () => {
  render2026();
  const income = screen.getByRole("spinbutton", { name: "Household income for 2025" });

  // 40 000 over three is 13 333,33: band 4, where the eldest child (8) gets nothing and the
  // younger one takes 88,43 plus the 39,28 increase.
  fireEvent.change(income, { target: { value: "40000" } });
  expect(screen.getByText("Band 4")).toBeTruthy();
  // The younger child's row, and the month, which is the same figure while the eldest gets nothing.
  expect(screen.getAllByText("€127.71").length).toBeGreaterThan(1);
  expect(screen.getAllByText("€0.00").length).toBeGreaterThan(0);

  // Above the fourth band's 18 287,50 the household is in band 5 and gets nothing.
  fireEvent.change(income, { target: { value: "60000" } });
  expect(screen.getByText("Band 5, no allowance")).toBeTruthy();
  expect(screen.getAllByText("€0.00").length).toBeGreaterThan(0);
  expect(screen.getByText(/Above €18,287\.50 of reference income/)).toBeTruthy();
});

it("adds and removes a child, and refuses an age it cannot read", () => {
  render2026();

  fireEvent.click(screen.getByRole("button", { name: "Add a child" }));
  // Three children divide 21 000 by four, still band 2, and the two children up to 36 months
  // each take the three-children increase of 92,32 instead of 57,64.
  expect(screen.getByText("€583.07")).toBeTruthy();
  expect(screen.getByLabelText("Age: Child 3")).toBeTruthy();

  const third = screen.getByRole("spinbutton", { name: "Age: Child 3" });
  fireEvent.change(third, { target: { value: "400" } });
  expect(third.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText("€583.07")).toBeNull();

  fireEvent.change(third, { target: { value: "24" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove Child 3" }));
  expect(screen.queryByLabelText("Age: Child 3")).toBeNull();
  expect(screen.getByText("€294.42")).toBeTruthy();
});

it("promises nothing to a household with no child", () => {
  render2026();

  fireEvent.click(screen.getByRole("button", { name: "Remove Child 2" }));
  // One child divides 21 000 by two, which is band 3, and the second child's increase is gone.
  expect(screen.getAllByText("€132.07").length).toBeGreaterThan(1);
  expect(screen.getByText("Band 3")).toBeTruthy();
  expect(screen.queryByText(/second child or a later one/)).toBeNull();
  // The last child cannot be removed: the estimate would have nothing to divide by.
  expect(screen.queryByRole("button", { name: "Remove Child 2" })).toBeNull();
});
