// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatMoney, toIntlLocale } from "@/lib/numberFormat";
import { getTranslations } from "@/lib/translations";
import { SUPPORTED_LANGS } from "@/lib/routes";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({ pushGtmEvent: (value: unknown) => pushGtmEvent(value), getPageType: () => "tools/vat" }));
const { default: Calculator } = await import("./VatExemptionCalculatorComp");
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-06-15T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); cleanup(); pushGtmEvent.mockClear(); });

const en = getTranslations("en");
const verdict = () => document.getElementById("vatExemption-verdict")?.textContent;

it.each(SUPPORTED_LANGS)("shows the worked example in %s", (locale) => {
  render(<Calculator locale={locale} />);
  const t = getTranslations(locale);
  expect(verdict()).toBe(t("tools.vatExemption.verdicts.exemptUntilYearEnd.title", { year: "2027", next: "2028" }));
  expect(document.getElementById("vatExemption-headroomCeiling")!.textContent).toBe(formatMoney(locale, 1350, { decimals: 0 }));
  expect(document.body.textContent).toContain(new Intl.DateTimeFormat(toIntlLocale(locale), { dateStyle: "long", timeZone: "UTC" }).format(new Date("2028-01-21T00:00:00Z")));
  expect(document.body.textContent).not.toContain("{{");
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("ends the exemption above €18,750 and sends only tool metadata once", () => {
  render(<Calculator locale="en" />);
  const current = screen.getByLabelText("Turnover in 2027, billed or expected");
  fireEvent.change(current, { target: { value: "18751" } });
  expect(verdict()).toBe("The exemption ends during 2027");
  expect(document.getElementById("vatExemption-condition-currentYear")!.textContent).toContain("above €18,750");
  fireEvent.change(current, { target: { value: "9000" } });
  expect(verdict()).toBe("Exempt in 2027");
  expect(pushGtmEvent.mock.calls).toEqual([[{ event: "tool_used", tool: "vat_exemption", page_type: "tools/vat" }]]);
});

it("moves the year and its dates together", () => {
  render(<Calculator locale="en" />);
  fireEvent.click(screen.getByRole("button", { name: "2026" }));
  expect(screen.getByLabelText("Turnover in 2025")).toBeTruthy();
  expect(verdict()).toBe("Exempt in 2026, VAT from 2027");
  expect(document.body.textContent).toContain("22 January 2027");
});

it("asks only the questions that fit the situation", () => {
  render(<Calculator locale="en" />);
  fireEvent.click(screen.getByRole("button", { name: en("tools.vatExemption.statuses.normal") }));
  expect(screen.queryByLabelText("Turnover in 2026")).toBeNull();
  expect(screen.getByLabelText(en("tools.vatExemption.circumstances.optedWithinFiveYears", { optionYears: "5" }))).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Expected turnover in 2027"), { target: { value: "12000" } });
  expect(verdict()).toBe("You can be exempt from 2028");
  fireEvent.click(screen.getByRole("button", { name: en("tools.vatExemption.statuses.starting") }));
  expect(screen.queryByLabelText(en("tools.vatExemption.circumstances.optedWithinFiveYears", { optionYears: "5" }))).toBeNull();
  fireEvent.click(screen.getByLabelText(en("tools.vatExemption.circumstances.restartedWithin12Months", { months: "12" })));
  expect(verdict()).toBe("Charge VAT after the restart");
});

it("hides the verdict while an amount is missing", () => {
  render(<Calculator locale="en" />);
  fireEvent.change(screen.getByLabelText("Turnover in 2026"), { target: { value: "" } });
  expect(verdict()).toBeUndefined();
  expect(screen.getByRole("alert").textContent).toBe(en("tools.vatExemption.errors.summary"));
});

describe("the switch back to the exemption in January", () => {
  const openAt = (instant: string, locale: (typeof SUPPORTED_LANGS)[number] = "en") => {
    vi.setSystemTime(new Date(instant));
    render(<Calculator locale={locale} />);
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: getTranslations(locale)("tools.vatExemption.statuses.normal") }));
  };

  it("points to last year until the last minute of 31 January in Lisbon, and checks it with one tap", () => {
    openAt("2027-01-31T23:59:59Z");
    expect(screen.getByRole("note").textContent).toContain("your 2026 turnover is what counts. The change declaration is due by 31 January 2027.");
    // This year's estimate, which must not become last year's turnover.
    fireEvent.change(screen.getByLabelText("Expected turnover in 2027"), { target: { value: "30000" } });
    fireEvent.click(screen.getByRole("button", { name: "Check 2026" }));
    expect(verdict()).toBe("You can be exempt from 2027");
    expect(document.body.textContent).toContain("31 January 2027");
    expect(screen.queryByRole("note")).toBeNull();
    const turnover = screen.getByLabelText<HTMLInputElement>("Turnover in 2026");
    expect(turnover.value).toBe("14200");
    expect(document.activeElement).toBe(turnover);
  });

  it("is gone from the first minute of 1 February", () => {
    openAt("2027-02-01T00:00:00Z");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it.each(SUPPORTED_LANGS)("gives the year and the closing date in %s", (locale) => {
    openAt("2027-01-05T12:00:00Z", locale);
    const text = screen.getByRole("note").textContent;
    expect(text).toContain("2026");
    expect(text).toContain(new Intl.DateTimeFormat(toIntlLocale(locale), { dateStyle: "long", timeZone: "UTC" }).format(new Date("2027-01-31T00:00:00Z")));
    expect(text).not.toMatch(/\{\{|tools\.vatExemption/);
  });
});
