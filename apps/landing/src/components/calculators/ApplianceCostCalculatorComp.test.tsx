// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/numberFormat";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({ pushGtmEvent: (payload: unknown) => pushGtmEvent(payload), getPageType: () => "tools/appliance-running-cost-calculator" }));
const { default: ApplianceCostCalculatorComp } = await import("./ApplianceCostCalculatorComp");

afterEach(() => { cleanup(); pushGtmEvent.mockClear(); });

const text = (id: string) => document.getElementById(id)?.textContent;
const euros = (value: number, decimals = 2) => formatMoney("en", value, { decimals });
const field = (name: string) => screen.getByRole("spinbutton", { name }) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const chip = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

it("opens on the 2000 W heater, 3 h a day every day, at ERSE's dated regulated price", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  expect((screen.getByRole("radio", { name: "Power (W)" }) as HTMLInputElement).checked).toBe(true);
  expect(chip("Heater")).toBe("true");
  expect(field("Price per kWh").value).toBe("0.2153");
  expect(text("appliance-month-cost")).toBe(euros(39.29));
  expect(text("appliance-month-kwh")).toBe("183 kWh");
  expect(text("appliance-use-cost")).toBe(euros(1.29));
  expect(text("appliance-use-kwh")).toBe("6 kWh");
  expect(screen.getByText("Each use, 3 h")).toBeTruthy();
  expect(text("appliance-year-cost")).toBe(euros(471.51));
  expect(text("appliance-year-kwh")).toBe("2,190 kWh");
  expect(screen.getByText("Price: ERSE's regulated simple tariff from 1 January 2027, with IEC and 23% VAT.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Compare electricity tariffs to pay less per kWh" }).getAttribute("href")).toBe("/en/tools/electricity-tariff-comparison");
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("follows the power, hours and days, and unpresses the example once changed", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  type("Days a week", "5");
  expect(chip("Heater")).toBe("false");
  // 6 kWh x 5 days x 365/7 weeks = 1564.29 kWh a year.
  expect(text("appliance-year-kwh")).toBe("1,564 kWh");
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({ event: "tool_used", tool: "appliance_cost", page_type: "tools/appliance-running-cost-calculator" });
  press("Kettle");
  expect(chip("Kettle")).toBe("true");
  expect(field("Power").value).toBe("2000");
  expect(text("appliance-use-kwh")).toBe("0.5 kWh");
});

it("reads a fridge label of 250 kWh a year as the whole year", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: "Energy label" }));
  expect(chip("Fridge")).toBe("true");
  expect(field("Consumption on the label").value).toBe("181");
  expect(screen.queryByRole("spinbutton", { name: "Cycles a week" })).toBeNull();
  type("Consumption on the label", "250");
  expect(text("appliance-month-cost")).toBe(euros(4.49));
  expect(text("appliance-month-kwh")).toBe("20.8 kWh");
  // 250 kWh x 0.2153 is 53.825, a hair below it in floating point.
  expect(text("appliance-year-cost")).toBe(euros(53.82));
  expect(screen.getByText("Each day")).toBeTruthy();
  expect(screen.getByText("kWh/year")).toBeTruthy();
});

it("reads a washing machine label per 100 cycles at 4 cycles a week", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: "Energy label" }));
  press("Washing machine");
  expect(field("Consumption on the label").value).toBe("57");
  expect(field("Cycles a week").value).toBe("3");
  type("Consumption on the label", "50");
  type("Cycles a week", "4");
  expect(text("appliance-use-cost")).toBe(euros(0.11));
  expect(text("appliance-use-kwh")).toBe("0.5 kWh");
  expect(text("appliance-month-cost")).toBe(euros(1.87));
  expect(text("appliance-year-cost")).toBe(euros(22.45));
  expect(screen.getByText("Each cycle")).toBeTruthy();
});

it("reads a TV label per 1000 h at 4 hours a day", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("radio", { name: "Energy label" }));
  press("TV");
  type("Consumption on the label", "80");
  type("Hours a day", "4");
  expect(text("appliance-use-cost")).toBe(euros(0.069, 3));
  expect(text("appliance-use-kwh")).toBe("0.32 kWh");
  expect(text("appliance-month-cost")).toBe(euros(2.1));
  expect(text("appliance-year-cost")).toBe(euros(25.15));
  expect(text("appliance-year-kwh")).toBe("117 kWh");
});

it("keeps each mode's fields when switching back and forth", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  type("Power", "1500");
  fireEvent.click(screen.getByRole("radio", { name: "Energy label" }));
  press("Dishwasher");
  fireEvent.click(screen.getByRole("radio", { name: "Power (W)" }));
  expect(field("Power").value).toBe("1500");
  fireEvent.click(screen.getByRole("radio", { name: "Energy label" }));
  expect(chip("Dishwasher")).toBe("true");
  expect(field("Consumption on the label").value).toBe("80");
});

it("takes a typed price, names it, and resets it to ERSE's", () => {
  render(<ApplianceCostCalculatorComp locale="en" />);
  type("Price per kWh", "0.15");
  // 182.5 kWh x 0.15 = 27.375.
  expect(text("appliance-month-cost")).toBe(euros(27.38));
  expect(screen.getByText("Price: the one you entered.")).toBeTruthy();
  press("Use ERSE's regulated price (€0.2153/kWh)");
  expect(field("Price per kWh").value).toBe("0.2153");
  expect(text("appliance-month-cost")).toBe(euros(39.29));
});

it("asks for a value instead of a result, and flags the field, when the price is empty", () => {
  render(<ApplianceCostCalculatorComp locale="pt" />);
  type("Preço por kWh", "");
  expect(field("Preço por kWh").value).toBe("");
  expect(field("Preço por kWh").getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById("appliance-month-cost")).toBeNull();
  expect(screen.getByText("Verifica os campos assinalados para ver o custo.")).toBeTruthy();
});
