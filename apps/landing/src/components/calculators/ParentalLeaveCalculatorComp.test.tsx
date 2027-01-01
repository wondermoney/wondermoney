// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PARENTAL_LEAVE_EXAMPLE, computeParentalLeave } from "@/lib/calculators/parentalLeave";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-parental-leave-calculator",
}));

const { default: ParentalLeaveCalculatorComp } = await import("./ParentalLeaveCalculatorComp");

/** The headline figure: the household's total from Segurança Social. */
const headline = () => document.querySelector("#parentalLeave-household")?.textContent;

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

/** The 2026 rules, chosen on the page: the same choice the example makes, 30 days shorter. */
const EXAMPLE_2026 = { ...PARENTAL_LEAVE_EXAMPLE, year: 2026, arrangement: "shared150" } as const;
const render2026 = () => {
  render(<ParentalLeaveCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
};

const euros = (cents: number) =>
  new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(cents / 100);

it("shows the example, its months and tracks one edit with metadata only", () => {
  const outcome = computeParentalLeave(PARENTAL_LEAVE_EXAMPLE);
  if (!outcome.ok) throw new Error("example must be valid");
  const { result } = outcome;

  render(<ParentalLeaveCalculatorComp locale="en" />);
  expect(headline()).toBe(euros(result.householdBenefitCents));
  expect(pushGtmEvent).not.toHaveBeenCalled();
  // One row per month of the leave, from the first day to the last.
  for (const row of result.months) expect(document.querySelector(`#parentalLeave-month-${row.month}`)).toBeTruthy();
  expect(document.querySelectorAll("tbody tr")).toHaveLength(result.months.length);

  const cheap = computeParentalLeave({ ...PARENTAL_LEAVE_EXAMPLE, motherReference: 1 });
  if (!cheap.ok) throw new Error("input must be valid");
  const reference = screen.getAllByRole("spinbutton", { name: "Reference remuneration a month" })[0];
  fireEvent.change(reference, { target: { value: "1" } });
  expect(headline()).toBe(euros(cheap.result.householdBenefitCents));
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used",
    tool: "parental_leave",
    page_type: "tools/portugal-parental-leave-calculator",
  });
});

it("changes the household total with the arrangement, and only offers part-time when there is a day 121", () => {
  const shared = computeParentalLeave(EXAMPLE_2026);
  const unshared = computeParentalLeave({ ...EXAMPLE_2026, arrangement: "days120" });
  const plain = computeParentalLeave({ ...EXAMPLE_2026, arrangement: "days150" });
  if (!shared.ok || !unshared.ok || !plain.ok) throw new Error("inputs must be valid");

  render2026();
  const arrangement = screen.getByRole("combobox", { name: "Leave and sharing arrangement" });
  // The 150-day arrangement has days after day 120, so the part-time question is offered.
  expect(screen.getByRole("combobox", { name: "The days after day 120" })).toBeTruthy();

  fireEvent.change(arrangement, { target: { value: "days150" } });
  expect(headline()).toBe(euros(plain.result.householdBenefitCents));

  fireEvent.change(arrangement, { target: { value: "days120" } });
  expect(headline()).toBe(euros(unshared.result.householdBenefitCents));
  // The 120-day arrangement ends on day 120: nothing to take with part-time work.
  expect(screen.queryByRole("combobox", { name: "The days after day 120" })).toBeNull();
});

it("takes the social subsidy at the index and hides the pay it does not use", () => {
  render2026();
  expect(screen.getAllByRole("spinbutton", { name: "Reference remuneration a month" })).toHaveLength(2);

  const regimes = screen.getAllByRole("combobox", { name: "Social protection" });
  fireEvent.change(regimes[0], { target: { value: "social" } });

  // One reference field left: the father's.
  expect(screen.getAllByRole("spinbutton", { name: "Reference remuneration a month" })).toHaveLength(1);
  expect(screen.getByText(/the day is a share of the social support index/)).toBeTruthy();
});

it("adds the days of a multiple birth and says so", () => {
  const twins = computeParentalLeave({ ...EXAMPLE_2026, children: 2 });
  if (!twins.ok) throw new Error("input must be valid");

  render2026();
  const children = screen.getByRole("spinbutton", { name: "Children born at the same time" });
  fireEvent.change(children, { target: { value: "2" } });

  expect(headline()).toBe(euros(twins.result.householdBenefitCents));
  expect(screen.getByText(/30 days per child beyond the first, paid at 100%/)).toBeTruthy();
});

it("names the rate of each kind of day, the multiple birth's 100% days included", () => {
  const twins = computeParentalLeave({ ...EXAMPLE_2026, arrangement: "shared180", children: 2 });
  if (!twins.ok) throw new Error("input must be valid");

  render2026();
  fireEvent.change(screen.getByRole("combobox", { name: "Leave and sharing arrangement" }), {
    target: { value: "shared180" },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Children born at the same time" }), {
    target: { value: "2" },
  });

  const note = document.querySelector("#parentalLeave-benefit")?.textContent ?? "";
  // Her day at 83% and her 100% day for the days the second child adds: both are named.
  expect(twins.result.mother.arrangementDailyCents).not.toBe(twins.result.mother.fullDailyCents);
  expect(note).toContain(euros(twins.result.mother.arrangementDailyCents));
  expect(note).toContain(euros(twins.result.mother.fullDailyCents));
  expect(note).toContain(euros(twins.result.father.fullDailyCents));
});

it("takes every day after day 120 into part-time, and says how long the leave runs", () => {
  const partTime = computeParentalLeave({ ...EXAMPLE_2026, arrangement: "shared180", flexibility: "partTime" });
  if (!partTime.ok) throw new Error("input must be valid");

  render2026();
  const arrangement = screen.getByRole("combobox", { name: "Leave and sharing arrangement" });
  fireEvent.change(arrangement, { target: { value: "shared180" } });
  const flexibility = screen.getByRole("combobox", { name: "The days after day 120" });
  fireEvent.change(flexibility, { target: { value: "partTime" } });

  expect(headline()).toBe(euros(partTime.result.householdBenefitCents));
  // 60 days of a 180-day arrangement fall after day 120: the leave runs to 240 days.
  expect(partTime.result.totalDays).toBe(240);
  expect(screen.getByText("240 days")).toBeTruthy();
  const note = document.querySelector("#parentalLeave-partTime")?.textContent ?? "";
  expect(note).toContain("60");
  expect(note).toContain("120");
});

it("offers part-time when the days of a multiple birth run past day 120", () => {
  render2026();
  // The 120-day leave ends on day 120 with one child.
  const arrangement = screen.getByRole("combobox", { name: "Leave and sharing arrangement" });
  fireEvent.change(arrangement, { target: { value: "days120" } });
  expect(screen.queryByRole("combobox", { name: "The days after day 120" })).toBeNull();
  const children = screen.getByRole("spinbutton", { name: "Children born at the same time" });
  // A second child adds 30 days, so the leave runs to day 150 and part of it may be halved.
  fireEvent.change(children, { target: { value: "2" } });
  expect(screen.getByRole("combobox", { name: "The days after day 120" })).toBeTruthy();
});

it("starts from the 2027 rules and offers that year's arrangements", () => {
  render(<ParentalLeaveCalculatorComp locale="en" />);
  expect((screen.getByRole("radio", { name: "2027" }) as HTMLInputElement).checked).toBe(true);
  const arrangement = screen.getByRole("combobox", { name: "Leave and sharing arrangement" });
  expect([...arrangement.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
    "150 days, unshared — 100%",
    "180 days, unshared — 83%",
    "180 days shared, 30 each — 100%",
    "210 days shared, 30 each — 86%",
    "210 days, 60 of them with the father — 90%",
  ]);
  // 150 days at 60 a day, and 42 + 30 days at 50.
  expect(headline()).toBe("€12,600.00");
  expect(screen.getByRole("combobox", { name: "The days after day 150" })).toBeTruthy();
  expect(screen.getByText(/28 \+ 14 exclusive days/)).toBeTruthy();
  expect(screen.getByText(/It uses the rules of 2027, the year the leave starts/)).toBeTruthy();
});

it("says the social subsidy ended instead of offering it for 2027", () => {
  render(<ParentalLeaveCalculatorComp locale="en" />);
  expect(screen.queryByRole("combobox", { name: "Social protection" })).toBeNull();
  expect(document.querySelector("#parentalLeave-noContributions")?.textContent).toContain("ended on 31 December 2026");

  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(screen.getAllByRole("combobox", { name: "Social protection" })).toHaveLength(2);
  expect(document.querySelector("#parentalLeave-noContributions")).toBeNull();
});

it("keeps the chosen arrangement when the year changes", () => {
  render(<ParentalLeaveCalculatorComp locale="en" />);
  const arrangement = screen.getByRole("combobox", { name: "Leave and sharing arrangement" }) as HTMLSelectElement;
  fireEvent.change(arrangement, { target: { value: "shared210Long" } });
  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(arrangement.value).toBe("shared180Long");
  expect(screen.getByText(/It uses the rules of 2026/)).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "2027" }));
  expect(arrangement.value).toBe("shared210Long");
});
