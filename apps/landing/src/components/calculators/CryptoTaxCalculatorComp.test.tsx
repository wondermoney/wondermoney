// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/numberFormat";
import { getTranslations } from "@/lib/translations";
import { SUPPORTED_LANGS } from "@/lib/routes";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({ pushGtmEvent: (value: unknown) => pushGtmEvent(value), getPageType: () => "tools/crypto" }));
const { default: Calculator } = await import("./CryptoTaxCalculatorComp");
afterEach(() => { cleanup(); pushGtmEvent.mockClear(); });

it.each(SUPPORTED_LANGS)("shows the worked example in %s", (locale) => {
  render(<Calculator locale={locale} />);
  expect(document.getElementById("cryptoTax-tax")!.textContent).toBe(formatMoney(locale, 322, { decimals: 2 }));
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("updates the annual result and sends only tool metadata once", () => {
  render(<Calculator locale="en" />);
  fireEvent.change(screen.getAllByLabelText("Gross sale proceeds")[0], { target: { value: "7000" } });
  expect(document.getElementById("cryptoTax-tax")!.textContent).toBe(formatMoney("en", 462, { decimals: 2 }));
  fireEvent.change(screen.getAllByLabelText("Gross sale proceeds")[0], { target: { value: "7500" } });
  expect(pushGtmEvent.mock.calls).toEqual([[{ event: "tool_used", tool: "crypto_tax", page_type: "tools/crypto" }]]);
});

it("hides every total for unsupported operations and restores it when corrected", () => {
  render(<Calculator locale="en" />);
  const kind = screen.getAllByLabelText("Disposal type")[0];
  fireEvent.change(kind, { target: { value: "swap" } });
  expect(document.getElementById("cryptoTax-tax")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain(getTranslations("en")("tools.cryptoTax.blocked"));
  fireEvent.change(kind, { target: { value: "cash" } });
  expect(document.getElementById("cryptoTax-tax")!).toBeTruthy();
});

it("does not show a stale estimate with missing amounts, the wrong year, or unconfirmed scope", () => {
  render(<Calculator locale="en" />);
  const amount = screen.getAllByLabelText("Gross sale proceeds")[0];
  fireEvent.change(amount, { target: { value: "" } });
  expect(document.getElementById("cryptoTax-tax")).toBeNull();
  fireEvent.change(amount, { target: { value: "6500" } });
  fireEvent.change(screen.getAllByLabelText("Sale date")[0], { target: { value: "2027-01-01" } });
  expect(document.getElementById("cryptoTax-tax")).toBeNull();
  fireEvent.change(screen.getAllByLabelText("Sale date")[0], { target: { value: "2026-06-10" } });
  fireEvent.click(screen.getByLabelText(getTranslations("en")("tools.cryptoTax.confirm.resident")));
  expect(document.getElementById("cryptoTax-tax")).toBeNull();
});

it("takes the income year from the first sale and estimates 2027 once every sale is in it", () => {
  render(<Calculator locale="en" />);
  expect(screen.getByText("Income year: 2026")).toBeTruthy();
  const dates = () => screen.getAllByLabelText("Sale date");
  fireEvent.change(dates()[0], { target: { value: "2027-01-01" } });
  expect(screen.getByText("Income year: 2027")).toBeTruthy();
  expect(screen.getAllByText(/outside the income year 2027/)).toHaveLength(2);
  fireEvent.click(screen.getAllByRole("button", { name: "Remove lot" })[2]);
  fireEvent.click(screen.getAllByRole("button", { name: "Remove lot" })[1]);
  expect(screen.getByText("2027 annual estimate")).toBeTruthy();
  expect(document.getElementById("cryptoTax-tax")!.textContent).toBe(formatMoney("en", 406, { decimals: 2 }));
});

it("adds and removes FIFO lots without leaving an empty annual estimate", () => {
  render(<Calculator locale="en" />);
  fireEvent.click(screen.getByRole("button", { name: "Add FIFO lot" }));
  expect(screen.getAllByLabelText("Disposal type")).toHaveLength(4);
  expect(document.getElementById("cryptoTax-tax")).toBeNull();
  while (screen.queryAllByRole("button", { name: "Remove lot" }).length) {
    fireEvent.click(screen.getAllByRole("button", { name: "Remove lot" })[0]);
  }
  expect(document.getElementById("cryptoTax-tax")).toBeNull();
});
