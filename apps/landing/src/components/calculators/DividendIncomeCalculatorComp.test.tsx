// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import { formatMoney } from "@/lib/numberFormat";
import { SUPPORTED_LANGS, toLocalizedPath } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { getToolStaticPaths } from "@/lib/pageStaticPaths";
import DividendIncomeCalculatorComp from "./DividendIncomeCalculatorComp";

vi.mock("@/lib/gtm", () => ({ getPageType: vi.fn(() => "tools/dividend-income-calculator"), pushGtmEvent: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const money = (value: number) => formatMoney("en", value, { decimals: 2 });

it("updates the capital and income without a submit action, preserving the target when changing period", async () => {
  const user = userEvent.setup();
  const { container } = render(<DividendIncomeCalculatorComp locale="en" />);
  expect(container.querySelector("#dividend-capital")?.textContent).toBe(money(416_666.666667));
  await user.selectOptions(screen.getByRole("combobox", { name: "Income period" }), "annual");
  expect(screen.getByRole("spinbutton", { name: "Net income target" }).getAttribute("aria-valuenow")).toBe("12000");
  expect(container.querySelector("#dividend-capital")?.textContent).toBe(money(416_666.666667));
  const target = screen.getByRole("spinbutton", { name: "Net income target" });
  await user.clear(target);
  await user.type(target, "24000");
  expect(container.querySelector("#dividend-capital")?.textContent).toBe(money(833_333.333333));
  await user.selectOptions(screen.getByRole("combobox"), "monthly");
  expect(target.getAttribute("aria-valuenow")).toBe("2000");
});

it("uses the monthly target it shows, to the cent, after switching from a year", async () => {
  const user = userEvent.setup();
  const { container } = render(<DividendIncomeCalculatorComp locale="en" />);
  const target = screen.getByRole("spinbutton", { name: "Net income target" }) as HTMLInputElement;
  await user.selectOptions(screen.getByRole("combobox"), "annual");
  await user.clear(target);
  await user.type(target, "1000.50");
  await user.selectOptions(screen.getByRole("combobox"), "monthly");
  expect(target.value).toBe("83.38");
  expect(target.getAttribute("aria-valuenow")).toBe("83.38");
  const capital = container.querySelector("#dividend-capital")?.textContent;
  await user.clear(target);
  await user.type(target, "83.38");
  expect(container.querySelector("#dividend-capital")?.textContent).toBe(capital);
});

it("hides stale figures on empty or invalid input, links the error, and recovers", async () => {
  const user = userEvent.setup();
  const { container } = render(<DividendIncomeCalculatorComp locale="en" />);
  const tax = screen.getByRole("spinbutton", { name: "Effective dividend tax rate" });
  await user.clear(tax);
  expect(container.querySelector("#dividend-capital")).toBeNull();
  expect(tax.getAttribute("aria-invalid")).toBe("true");
  expect(tax.getAttribute("aria-describedby")).toBe("dividend-taxRate-error");
  expect(pushGtmEvent).not.toHaveBeenCalled();
  await user.type(tax, "100");
  expect(container.querySelector("#dividend-capital")).toBeNull();
  await user.clear(tax);
  await user.type(tax, "0");
  expect(container.querySelector("#dividend-capital")?.textContent).toBe(money(300_000));
  expect(tax.hasAttribute("aria-invalid")).toBe(false);
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({ event: "tool_used", tool: "dividend_income", page_type: getPageType() });
});

it("shows zero-yield sensitivity and applies an annual tax-free allowance", async () => {
  const user = userEvent.setup();
  const { container } = render(<DividendIncomeCalculatorComp locale="en" />);
  const allowance = screen.getByRole("spinbutton", { name: "Annual tax-free allowance" });
  await user.clear(allowance);
  await user.type(allowance, "12000");
  expect(container.querySelector("#dividend-capital")?.textContent).toBe(money(300_000));
  const lower = screen.getByRole("spinbutton", { name: "Lower annual yield" });
  await user.clear(lower);
  await user.type(lower, "0");
  expect(container.querySelector("#dividend-lower-capital")?.textContent).toBe("No finite capital");
  expect(container.querySelector("#dividend-lower-net")?.textContent).toBe(money(0));
  expect(pushGtmEvent).toHaveBeenCalledTimes(1);
});

it.each(SUPPORTED_LANGS)("renders localized inputs, results and a generated route in %s", (locale) => {
  const t = getTranslations(locale);
  const { container } = render(<DividendIncomeCalculatorComp locale={locale} />);
  expect(screen.getByRole("spinbutton", { name: t("tools.dividendIncome.targetIncome") })).toBeTruthy();
  expect(screen.getByRole("table", { name: t("tools.dividendIncome.incomeBreakdown") })).toBeTruthy();
  expect(container.textContent).not.toContain("tools.dividendIncome.");
  expect(getToolStaticPaths(locale).map(({ params }) => `/${locale}/tools/${params.tool}`)).toContain(toLocalizedPath("toolDividendIncome", locale));
});
