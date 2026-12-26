// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({ pushGtmEvent: (payload: unknown) => pushGtmEvent(payload), getPageType: () => "tools/portugal-retirement-age-calculator" }));
const { default: RetirementDateCalculatorComp } = await import("./RetirementDateCalculatorComp");

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 3, 12)); });
afterEach(() => { cleanup(); pushGtmEvent.mockClear(); vi.useRealTimers(); });

const text = (id: string) => document.getElementById(id)?.textContent;

it("leads with the date, its age and a portaria status, and counts down from today", () => {
  render(<RetirementDateCalculatorComp locale="en" />);
  expect(text("retirement-date")).toBe("15 March 2027");
  expect(text("retirement-status")).toBe("Set by portaria");
  expect(text("retirement-age")).toBe("66 years, 11 months");
  expect(text("retirement-remaining")).toBe("3 months, 12 days");
  expect(screen.getByRole("link", { name: "Portaria n.º 476/2025/1" }).getAttribute("href")).toBe("https://data.dre.pt/eli/port/476/2025/12/29/p/dre/pt/html");
  expect(screen.getByRole("link", { name: "Estimate your state pension" }).getAttribute("href")).toBe("/en/tools/portugal-state-pension-calculator");
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("links 2028 to its portaria and uses that age as an estimate for 2029", () => {
  render(<RetirementDateCalculatorComp locale="en" />);
  fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "1961-02-01" } });
  expect(text("retirement-date")).toBe("1 February 2028");
  expect(text("retirement-status")).toBe("Set by portaria");
  expect(text("retirement-age")).toBe("67 years");
  const act = "https://data.dre.pt/eli/port/583/2026/12/23/p/dre/pt/html";
  expect(screen.getByRole("link", { name: "Portaria n.º 583/2026/1" }).getAttribute("href")).toBe(act);
  fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "1962-01-01" } });
  expect(text("retirement-status")).toBe("Estimate");
  expect(screen.getByRole("link", { name: /2028/ }).getAttribute("href")).toBe(act);
  expect(screen.getByText("The portaria for 2029 is due in December 2027.")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({ event: "tool_used", tool: "retirement_date", page_type: "tools/portugal-retirement-age-calculator" });
});

it("says when the date has passed, and hides the result for an invalid birth date", () => {
  render(<RetirementDateCalculatorComp locale="pt" />);
  const field = screen.getByLabelText("Data de nascimento");
  fireEvent.change(field, { target: { value: "1956-07-15" } });
  expect(text("retirement-date")).toBe("1 de janeiro de 2023");
  expect(text("retirement-remaining")).toBe("Já atingida");
  fireEvent.change(field, { target: { value: "1940-01-01" } });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById("retirement-date")).toBeNull();
  expect(screen.getByText(/a partir de 1 de janeiro de 1948/)).toBeTruthy();
});
