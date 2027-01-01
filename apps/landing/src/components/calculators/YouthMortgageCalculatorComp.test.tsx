// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/youth-mortgage-calculator-portugal",
}));

const { default: YouthMortgageCalculatorComp } = await import("./YouthMortgageCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

it("keeps the checklist and the estimate apart and tracks metadata only", () => {
  render(<YouthMortgageCalculatorComp locale="en" />);
  expect(screen.getByText("3 of 5 conditions met by your answers.")).toBeTruthy();
  expect(screen.getAllByText("Not answered").length).toBeGreaterThan(0);
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.change(screen.getByRole("spinbutton", { name: /Your age/ }), { target: { value: "36" } });
  expect(screen.getByText("Not met")).toBeTruthy();
  expect(screen.queryByText(/eligible for/i)).toBeNull();

  const price = screen.getByRole("spinbutton", { name: /Purchase price/ });
  fireEvent.change(price, { target: { value: "0" } });
  expect(screen.getByText("Enter a price above zero.")).toBeTruthy();

  fireEvent.change(price, { target: { value: "200000" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: /Deposit/ }), { target: { value: "300000" } });
  expect(screen.getByText("The deposit cannot be more than the price.")).toBeTruthy();

  fireEvent.change(screen.getByRole("spinbutton", { name: /Deposit/ }), { target: { value: "20000" } });
  expect(screen.getByText("90.0%")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "youth_mortgage", page_type: "tools/youth-mortgage-calculator-portugal",
  });
});

it("shows that the guarantee covers contracts signed by 31 December 2027", () => {
  render(<YouthMortgageCalculatorComp locale="en" />);
  const notice = screen.getByRole("note");
  expect(notice.textContent).toContain("signed by 31 December 2027");
  expect(notice.textContent).toContain("564/2026/1");
});

it("takes the income limit from the year of the application and the taxes from the year of the deed", () => {
  render(<YouthMortgageCalculatorComp locale="en" />);
  const [appliedIn2026, deedIn2026] = screen.getAllByRole("radio", { name: "2026" }) as HTMLInputElement[];
  const [appliedIn2027, deedIn2027] = screen.getAllByRole("radio", { name: "2027" }) as HTMLInputElement[];
  fireEvent.change(screen.getByRole("spinbutton", { name: /Annual taxable income/ }), { target: { value: "88000" } });
  expect(screen.getByText(/€89,995 for loan applications made in 2027/)).toBeTruthy();
  expect(screen.queryByText("Not met")).toBeNull();
  expect(screen.getAllByText("€10,301.50")).toHaveLength(2);

  // Applied in December, deed in January: last year's bracket, this year's IMT table.
  fireEvent.click(appliedIn2026);
  expect(screen.getByText(/€86,634 for loan applications made in 2026/)).toBeTruthy();
  expect(screen.getByText("Not met")).toBeTruthy();
  expect(deedIn2027.checked).toBe(true);
  expect(screen.getAllByText("€10,301.50")).toHaveLength(2);

  fireEvent.click(deedIn2026);
  expect(screen.getAllByText("€10,542.04")).toHaveLength(2);
  // An application can't come after the deed, in either direction.
  fireEvent.click(appliedIn2027);
  expect(deedIn2027.checked).toBe(true);
  fireEvent.click(deedIn2026);
  expect(appliedIn2026.checked).toBe(true);
});
