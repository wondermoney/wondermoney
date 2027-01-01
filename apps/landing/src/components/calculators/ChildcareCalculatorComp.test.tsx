// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/childcare-cost-calculator",
}));

const { default: ChildcareCalculatorComp } = await import("./ChildcareCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

it("shows the example: a private creche, a mid-month start and a first year whose average is near the fee", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  // The creche asks 450,00 € a month and this household is in band 2, whose share would be 101,25 €.
  expect(screen.getByText("You pay a month")).toBeTruthy();
  expect(screen.getAllByText("€450.00").length).toBeGreaterThan(0);
  expect(screen.getByText("€101.25")).toBeTruthy();
  expect(screen.getByText("Band 2")).toBeTruthy();
  // 208,93 € for 13 of February's 28 days, then 450,00 € in each of the eleven months after it.
  expect(screen.getByText("€5,158.93")).toBeTruthy();
  expect(screen.getByText("€429.91")).toBeTruthy();
  expect(screen.getByText("Billed for 13 of the month's 28 days")).toBeTruthy();
  expect(screen.getByText(/This creche is not in the programme/)).toBeTruthy();
  // The child was born after 1 September 2021, so a covered creche would charge nothing.
  expect(screen.getByText(/would pay €0\.00 a month instead of €450\.00/)).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("bills nothing after the third birthday when it falls inside the first year", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("Child's date of birth"), { target: { value: "2024-04-12" } });

  // 208,93 € in February, 450,00 € in March, 165,00 € for 11 of April's 30 days.
  expect(screen.getByText("€823.93")).toBeTruthy();
  expect(screen.getByText("€68.66")).toBeTruthy();
  expect(screen.getByText("Billed for 11 of the month's 30 days")).toBeTruthy();
});

it("frees the fee in a creche the programme covers", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("Is the creche in the free-creche programme?"), {
    target: { value: "programme" },
  });

  expect(screen.getByText(/was born on or after 1 September 2021/)).toBeTruthy();
  // Nothing to pay, and the support is the whole fee.
  expect(screen.getAllByText("€0.00").length).toBeGreaterThan(0);
  expect(screen.getByText("€450.00")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "childcare", page_type: "tools/childcare-cost-calculator",
  });
});

it("bills the whole month when the creche does", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("How the creche bills a part month"), {
    target: { value: "fullMonth" },
  });

  // February is billed whole: 450,00 € × 12 months.
  expect(screen.getByText("€5,400.00")).toBeTruthy();
  expect(screen.queryByText("Billed for 13 of the month's 28 days")).toBeNull();
});

it("totals the twelve months from the start month, across the new year", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("Child's date of birth"), { target: { value: "2025-01-15" } });
  fireEvent.change(screen.getByLabelText("First day at the creche"), { target: { value: "2026-09-01" } });

  // September 2026 to August 2027: the whole fee twelve times, not the four months of a civil year.
  expect(screen.getByText("In the creche's first year, Sept 2026 to Aug 2027")).toBeTruthy();
  expect(screen.getByText("€5,400.00")).toBeTruthy();
  expect(screen.getByText("Average a month over that first year")).toBeTruthy();
  expect(screen.getByText("The creche's twelve months")).toBeTruthy();
});

it("refuses a date outside the years its tables cover", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("First day at the creche"), {
    target: { value: "2028-01-05" },
  });

  expect(screen.getByText("This estimate covers 2026 and 2027: enter a start date in one of those years.")).toBeTruthy();
  expect(screen.getByText("Check the marked fields to see the estimate.")).toBeTruthy();
});

it("keeps an empty fee empty, and asks for a positive one", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  const quote = screen.getByRole("spinbutton", { name: "What the creche asks a month" });
  fireEvent.change(quote, { target: { value: "" } });
  expect(quote.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Enter a number.")).toBeTruthy();
  expect(screen.getByText("Check the marked fields to see the estimate.")).toBeTruthy();

  fireEvent.change(quote, { target: { value: "0" } });
  expect(screen.getByText("Enter a positive number.")).toBeTruthy();
});

it("stops at the age a creche takes children to", () => {
  render(<ChildcareCalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("Child's date of birth"), {
    target: { value: "2024-02-16" },
  });

  expect(screen.getByText(/A creche takes children up to 3 years/)).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();
});
