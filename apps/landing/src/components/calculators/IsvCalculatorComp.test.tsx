// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/numberFormat";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({ pushGtmEvent: (payload: unknown) => pushGtmEvent(payload), getPageType: () => "tools/portugal-car-import-tax-isv-calculator" }));
const { default: IsvCalculatorComp } = await import("./IsvCalculatorComp");

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 3, 12)); });
afterEach(() => { cleanup(); pushGtmEvent.mockClear(); vi.useRealTimers(); });

const text = (id: string) => document.getElementById(id)?.textContent;
const euros = (value: number) => formatMoney("en", value, { decimals: 2 });
const preset = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("opens on a five-and-a-half-year-old EU diesel, itemised, with the next age band", () => {
  render(<IsvCalculatorComp locale="en" />);
  expect(screen.getByRole("button", { name: "EU diesel, 5 years" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByLabelText<HTMLInputElement>("Date of first registration").value).toBe("2021-06-03");
  expect(text("isv-total")).toBe(euros(1746.68));
  expect(text("isv-result-engine")).toBe(euros(2769.9));
  expect(text("isv-result-co2")).toBe(euros(369.01));
  expect(text("isv-result-diesel")).toBe(euros(500));
  expect(text("isv-result-age")).toBe(euros(-1892.23));
  expect(screen.getByText("Age reduction, 52%")).toBeTruthy();
  expect(screen.getByText("More than 5 to 6 years · 60% from 4 June 2027")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Work out this car's yearly IUC" }).getAttribute("href")).toBe("/en/tools/portugal-vehicle-tax-iuc-calculator");
  expect(screen.getByRole("link", { name: "Simulate the car loan" }).getAttribute("href")).toBe("/en/tools/car-loan-calculator");
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("matches the worked check for a new petrol car and drops the age and diesel rows", () => {
  render(<IsvCalculatorComp locale="en" />);
  preset("New petrol");
  expect(text("isv-total")).toBe(euros(2274.83));
  expect(document.getElementById("isv-result-age")).toBeNull();
  expect(document.getElementById("isv-result-diesel")).toBeNull();
  expect(screen.queryByLabelText("Date of first registration")).toBeNull();
  expect(screen.queryByLabelText("Particles below 0.001 g/km")).toBeNull();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({ event: "tool_used", tool: "isv", page_type: "tools/portugal-car-import-tax-isv-calculator" });
});

it("shows the plug-in hybrid rate, why it is lost, and the Euro 6e-bis threshold", () => {
  render(<IsvCalculatorComp locale="en" />);
  preset("Plug-in hybrid");
  expect(text("isv-total")).toBe(euros(544.77));
  expect(screen.getByText("Reduced rate, pays 25%")).toBeTruthy();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Electric range" }), { target: { value: "40" } });
  expect(screen.getByText("No reduced rate")).toBeTruthy();
  expect(screen.getByText("Needs 50 km or more and under 50 g/km")).toBeTruthy();
  expect(text("isv-total")).toBe(euros(2179.08));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Electric range" }), { target: { value: "60" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Official CO2 emissions" }), { target: { value: "60" } });
  expect(text("isv-total")).toBe(euros(2192.28));
  fireEvent.click(screen.getByRole("checkbox", { name: "Approved under Euro 6e-bis" }));
  expect(text("isv-total")).toBe(euros(548.07));
  expect(screen.getByText("Plug-in hybrid, Euro 6e-bis")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Plug-in hybrid" }).getAttribute("aria-pressed")).toBe("false");
});

it("charges an electric car nothing and adds the purchase price to the budget", () => {
  render(<IsvCalculatorComp locale="en" />);
  preset("Electric");
  expect(text("isv-total")).toBe(euros(0));
  expect(screen.getByText("Electric cars are outside ISV.")).toBeTruthy();
  expect(screen.queryByRole("spinbutton", { name: "Engine size" })).toBeNull();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Purchase price (optional)" }), { target: { value: "30000" } });
  expect(text("isv-result-budget")).toBe(euros(30000));
});

it("drops the diesel surcharge when the particles are low, and flags a future registration", () => {
  render(<IsvCalculatorComp locale="pt" />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Partículas abaixo de 0,001 g/km" }));
  expect(text("isv-result-diesel")).toBe(formatMoney("pt", 0, { decimals: 2 }));
  expect(text("isv-total")).toBe(formatMoney("pt", 1506.68, { decimals: 2 }));
  const date = screen.getByLabelText("Data da primeira matrícula");
  fireEvent.change(date, { target: { value: "2027-01-01" } });
  expect(date.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Indica uma data que não seja no futuro.")).toBeTruthy();
  expect(document.getElementById("isv-total")).toBeNull();
});
