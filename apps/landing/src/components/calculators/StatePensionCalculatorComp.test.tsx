// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  STATE_PENSION_COMPARISON_EXAMPLE,
  STATE_PENSION_EXAMPLE,
  compareStatePension,
  computeStatePension,
} from "@/lib/calculators/statePension";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-state-pension-calculator",
}));

const { default: StatePensionCalculatorComp } = await import("./StatePensionCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

it("shows the example, explains edge cases and tracks one edit with metadata only", () => {
  const outcome = computeStatePension(STATE_PENSION_EXAMPLE);
  if (!outcome.ok) throw new Error("example must be valid");
  const euros = (cents: number) =>
    new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(cents / 100);

  render(<StatePensionCalculatorComp locale="en" />);
  expect(document.getElementById("state-pension-monthly")?.textContent).toBe(euros(outcome.result.monthlyCents));
  expect(screen.getAllByText(/rough estimate/i).length).toBeGreaterThan(0);
  expect(screen.getByRole("link", { name: "Open the official simulator" }).getAttribute("href")).toBe(
    "https://www.seg-social.pt/ptss/pssd/menu/simuladores/simulador-pensoes",
  );
  expect(screen.getByRole("link", { name: /FIRE calculator/ }).getAttribute("href")).toBe("/en/fire-calculator");
  expect(pushGtmEvent).not.toHaveBeenCalled();

  const years = screen.getByRole("spinbutton", { name: "Years of contributions at retirement" });
  fireEvent.change(years, { target: { value: "10" } });
  expect(years.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText(/needs at least 15 years of contributions/)).toBeTruthy();
  expect(document.getElementById("state-pension-monthly")).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.change(years, { target: { value: "40" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Retirement age: years" }), { target: { value: "66" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Year the pension starts" }), { target: { value: "2026" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Retirement age: extra months" }), { target: { value: "9" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Average gross monthly salary (today's euros)" }), {
    target: { value: "1500" },
  });
  expect(document.getElementById("state-pension-monthly")?.textContent).toBe("€1,353.30");
  expect(screen.getByText(/no penalty and no bonus/)).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "state_pension", page_type: "tools/portugal-state-pension-calculator",
  });
});

it("shows the net pension after IRS next to the net pay", () => {
  const outcome = computeStatePension(STATE_PENSION_EXAMPLE);
  if (!outcome.ok) throw new Error("example must be valid");
  render(<StatePensionCalculatorComp locale="en" />);
  expect(screen.getByText("Estimated net pension (per payment, after IRS)")).toBeTruthy();
  expect(outcome.result.netPensionCents).toBeLessThan(outcome.result.monthlyCents);
  expect(outcome.result.pensionWithholdingCents).toBeGreaterThan(0);
});

it("shows the two dates side by side with their pensions, totals and break-even age", () => {
  const comparison = compareStatePension(STATE_PENSION_EXAMPLE, STATE_PENSION_COMPARISON_EXAMPLE);
  if (!comparison.ok || comparison.result.breakEvenAgeMonths === null) {
    throw new Error("the example must compare against its age without penalty");
  }
  const { entered, alternative, breakEvenAgeMonths, ahead } = comparison.result;
  const euros = (cents: number) =>
    new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(cents / 100);

  render(<StatePensionCalculatorComp locale="en" />);

  expect(document.getElementById("state-pension-compare-entered")?.textContent).toBe(
    euros(entered.result.monthlyCents),
  );
  expect(document.getElementById("state-pension-compare-alternative")?.textContent).toBe(
    euros(alternative.result.monthlyCents),
  );
  expect(screen.getByText(euros(entered.cumulativeCents))).toBeTruthy();
  expect(screen.getByText(euros(alternative.cumulativeCents))).toBeTruthy();
  expect(
    screen.getByText(
      `The later date catches up at ${Math.floor(breakEvenAgeMonths / 12)} years and ${breakEvenAgeMonths % 12} months: from then on it has paid out more in total.`,
    ),
  ).toBeTruthy();
  expect(ahead).toBe("alternative");
  expect(
    screen.getByText(
      `By age 85 the later date has paid out ${euros(alternative.cumulativeCents - entered.cumulativeCents)} more.`,
    ),
  ).toBeTruthy();
});

it("compares whatever date the visitor enters, and says when both dates are the same", () => {
  render(<StatePensionCalculatorComp locale="en" />);

  const years = screen.getByRole("spinbutton", { name: "Other date: retirement age (years)" });
  const months = screen.getByRole("spinbutton", { name: "Other date: retirement age (extra months)" });
  fireEvent.change(years, { target: { value: "70" } });
  fireEvent.change(months, { target: { value: "0" } });
  const waited = compareStatePension(STATE_PENSION_EXAMPLE, { ageYears: 70, ageMonths: 0 });
  if (!waited.ok) throw new Error("70 must be a valid comparison date");
  expect(document.getElementById("state-pension-compare-alternative")?.textContent).toBe(
    new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(
      waited.result.alternative.result.monthlyCents / 100,
    ),
  );
  expect(document.getElementById("state-pension-compare-alternative")?.textContent).not.toBe(
    document.getElementById("state-pension-compare-entered")?.textContent,
  );

  // Back to the date in the form: there is nothing to compare, and the page says so.
  fireEvent.change(years, { target: { value: String(STATE_PENSION_EXAMPLE.ageYears) } });
  fireEvent.change(months, { target: { value: String(STATE_PENSION_EXAMPLE.ageMonths) } });
  expect(screen.getByText(/The two dates are the same/)).toBeTruthy();
});

it("refuses a comparison date the career could not have reached", () => {
  render(<StatePensionCalculatorComp locale="en" />);
  // 46 years of contributions at 64 are fine; at 60 they would have started before 16.
  fireEvent.change(screen.getByRole("spinbutton", { name: "Years of contributions at retirement" }), {
    target: { value: "46" },
  });
  const years = screen.getByRole("spinbutton", { name: "Other date: retirement age (years)" });
  fireEvent.change(years, { target: { value: "60" } });
  expect(years.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText(/With 46 years of contributions this date is too early/)).toBeTruthy();
  // The form's own result is untouched by the comparison date's error.
  expect(document.getElementById("state-pension-monthly")).not.toBeNull();
  expect(document.getElementById("state-pension-compare-entered")).toBeNull();
});

it("says early retirement is not open under the general regime below 40 years, and names the other routes", () => {
  render(<StatePensionCalculatorComp locale="en" />);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Years of contributions at retirement" }), { target: { value: "38" } });
  expect(document.getElementById("state-pension-monthly")).toBeNull();
  const message = document.getElementById("state-pension-not-open")?.textContent ?? "";
  expect(message).toContain("Early retirement in the general regime needs 40 years of contributions");
  expect(message).toContain("66 years and 11 months");
  expect(message).toMatch(/long-term unemployment.*demanding professions.*sustainability factor can still apply.*very long careers.*disability/);
  expect(screen.queryByRole("combobox", { name: /reached 40 years/ })).toBeNull();
});

it("says which early-retirement regime was used and why the other pays a different amount", () => {
  render(<StatePensionCalculatorComp locale="en" />);
  const monthly = () => document.getElementById("state-pension-monthly")?.textContent;
  const withoutFactor = monthly();
  expect(screen.getByText(/your personal age: the 2027 normal age \(66 years and 11 months\)/)).toBeTruthy();
  expect(screen.getByText(/art\. 21\)\. It has no sustainability factor/)).toBeTruthy();

  const forty = screen.getByRole("combobox", { name: "When you reached 40 years of contributions" }) as HTMLSelectElement;
  expect(forty.value).toBe("at60");
  fireEvent.change(forty, { target: { value: "later" } });
  expect(screen.getByText(/sustainability factor of 0\.8196 also applies.*119\/2018, art\. 4/)).toBeTruthy();
  expect(monthly()).not.toBe(withoutFactor);
});
