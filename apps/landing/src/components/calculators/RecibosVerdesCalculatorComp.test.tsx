// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getTranslations } from "@/lib/translations";
import { toLocalizedPath } from "@/lib/routes";
import { recibosVerdesExampleValues } from "./recibosVerdesGuide";
import RecibosVerdesCalculatorComp from "./RecibosVerdesCalculatorComp";

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/lib/gtm", () => ({ pushGtmEvent: track, getPageType: () => "tools/recibos-verdes" }));
afterEach(() => { cleanup(); track.mockClear(); });

it("shows the contribution estimate, preceding income quarter and following payment months", () => {
  render(<RecibosVerdesCalculatorComp locale="en" />);
  expect(document.getElementById("rv-reserve")?.textContent).toBe("€299.60");
  expect(screen.getByText("€898.80")).toBeTruthy();
  expect(screen.getByText("April 2027", { selector: "th" })).toBeTruthy();
  expect(screen.getByText("10–20 May 2027")).toBeTruthy();
  expect(track).not.toHaveBeenCalled();
});

it("removes stale estimates on invalid income and records only tool metadata once", () => {
  render(<RecibosVerdesCalculatorComp locale="en" />);
  const field = screen.getByRole("spinbutton", { name: "Quarterly services received (70%)" });
  fireEvent.change(field, { target: { value: "" } });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById("rv-reserve")).toBeNull();
  expect(track).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "9000" } });
  expect(document.getElementById("rv-reserve")?.textContent).toBe("€449.40");
  fireEvent.change(field, { target: { value: "12000" } });
  expect(track).toHaveBeenCalledExactlyOnceWith({ event: "tool_used", tool: "recibos_verdes", page_type: "tools/recibos-verdes" });
});

it("offers the declarations of 2026 and 2027 and uses the IAS of the year picked", () => {
  render(<RecibosVerdesCalculatorComp locale="en" />);
  const period = screen.getByLabelText("Quarterly declaration month") as HTMLSelectElement;
  expect([...period.options].map((option) => option.value)).toEqual(["2026-1", "2026-4", "2026-7", "2026-10", "2027-1", "2027-4", "2027-7", "2027-10"]);
  fireEvent.change(screen.getByLabelText("Situation for all three contribution months"), { target: { value: "employment" } });
  expect(screen.getByText(/at least €555\.39 \(one IAS of 2027\)\. Only relevant monthly income above €2,221\.56/)).toBeTruthy();
  fireEvent.change(period, { target: { value: "2026-10" } });
  expect(screen.getByText(/at least €537\.13 \(one IAS of 2026\)\. Only relevant monthly income above €2,148\.52/)).toBeTruthy();
  expect(screen.getByText("December 2026", { selector: "th" })).toBeTruthy();
});

it("resets adjustment for qualifying employment and explains a confirmed exemption", () => {
  render(<RecibosVerdesCalculatorComp locale="en" />);
  fireEvent.change(screen.getByLabelText("Optional income adjustment"), { target: { value: "25" } });
  fireEvent.change(screen.getByLabelText("Situation for all three contribution months"), { target: { value: "employment" } });
  expect(document.getElementById("rv-reserve")?.textContent).toBe("€0.00");
  expect(screen.queryByLabelText("Optional income adjustment")).toBeNull();
  fireEvent.change(screen.getByLabelText("Situation for all three contribution months"), { target: { value: "pension" } });
  expect(screen.getByLabelText("Optional income adjustment").getAttribute("value") ?? (screen.getByLabelText("Optional income adjustment") as HTMLSelectElement).value).toBe("0");
  expect(screen.getByText(/legally compatible/)).toBeTruthy();
});

it.each(["pt", "en", "es", "fr", "de", "it"] as const)("keeps %s routes, copy, worked example and app link localized", (locale) => {
  const { container } = render(<RecibosVerdesCalculatorComp locale={locale} />);
  expect(container.textContent).not.toContain("tools.recibosVerdes.");
  const t = getTranslations(locale);
  expect(t("tools.recibosVerdes.guide.example", recibosVerdesExampleValues(locale))).not.toContain("{");
  expect(toLocalizedPath("toolRecibosVerdes", locale)).toMatch(new RegExp(`^/${locale}/tools/`));
  expect(container.querySelector(`a[href="https://app.wonder.money/${locale}/auth/signup"]`)).toBeTruthy();
});
