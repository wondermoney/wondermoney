// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ERSE_TARIFFS } from "@/lib/calculators/data/erseTariffs";
import { FUEL_PRICES_SOURCE } from "@/lib/calculators/data/fuelPrices";
import { regulatedElectricityPrice } from "@/lib/calculators/electricityTaxes";
import { TOLL_CALCULATORS, computeTripCost, latestFuelPrice, tripCostExample } from "@/lib/calculators/fuelCost";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/car-trip-cost-calculator-portugal",
}));

const { default: TripCostCalculatorComp } = await import("./TripCostCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

const eur = (value: number, decimals = 2) =>
  new Intl.NumberFormat("en", { style: "currency", currency: "EUR", minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
const text = (id: string) => document.getElementById(id)?.textContent;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });

it("leads with the cost per person for one traveller at DGEG's dated diesel average", () => {
  const outcome = computeTripCost(tripCostExample());
  if (!outcome.ok) throw new Error("example must be valid");
  render(<TripCostCalculatorComp locale="en" />);

  expect(Number(field("Price per litre").value)).toBe(latestFuelPrice("diesel"));
  expect(field("Travellers, driver included").value).toBe("1");
  expect(text("trip-per-person")).toBe(eur(outcome.result.perPerson));
  expect(text("trip-total")).toBe(eur(outcome.result.total));
  expect(document.getElementById("trip-split")).toBeNull();
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(FUEL_PRICES_SOURCE.asOf));
  expect(screen.getByText(new RegExp(`Price: DGEG's national average on ${day}\\.`))).toBeTruthy();
  expect(screen.getByRole("link", { name: "See today's fuel prices and the cheapest stations" }).getAttribute("href")).toBe(
    "/en/tools/fuel-prices-portugal",
  );
  for (const calculator of TOLL_CALCULATORS) {
    expect(document.querySelector(`a[href="${calculator.url}"]`)).toBeTruthy();
  }
  // No help text under the fields: what a field means is in the guide.
  expect(document.querySelector('[id$="-help"]')).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("doubles the fuel on a return trip, keeps the tolls, and splits the leftover cents", () => {
  render(<TripCostCalculatorComp locale="en" />);
  type("Distance one way", "300");
  type("Consumption", "5.5");
  type("Price per litre", "1.882");
  type("Tolls for the whole trip", "7.40");
  type("Travellers, driver included", "3");
  // 300 km x 5.5 L/100 km x 1.882 EUR = 31.05 EUR + 7.40 EUR = 38.45 EUR for three.
  expect(text("trip-energy-cost")).toBe(eur(31.05));
  expect(text("trip-total")).toBe(eur(38.45));
  expect(text("trip-per-person")).toBe(eur(12.82));
  expect(text("trip-split")).toBe(`2 × ${eur(12.82)} + 1 × ${eur(12.81)}`);

  fireEvent.click(screen.getByRole("button", { name: "Return" }));
  expect(screen.getByRole("button", { name: "Return" }).getAttribute("aria-pressed")).toBe("true");
  expect(text("trip-distance-total")).toBe("600 km");
  expect(text("trip-energy-cost")).toBe(eur(62.11));
  expect(text("trip-tolls-total")).toBe(eur(7.4));
  // 62.11 + 7.40 = 69.51 EUR: 23.17 each, exactly.
  expect(text("trip-total")).toBe(eur(69.51));
  expect(text("trip-per-person")).toBe(eur(23.17));
  expect(document.getElementById("trip-split")).toBeNull();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used",
    tool: "trip_cost",
    page_type: "tools/car-trip-cost-calculator-portugal",
  });
});

it("switches to kWh and ERSE's regulated price for an electric car, and back", () => {
  render(<TripCostCalculatorComp locale="en" />);
  type("Price per litre", "1.5");
  fireEvent.click(screen.getByRole("button", { name: "Electric" }));

  expect(field("Price per kWh").value).toBe(String(regulatedElectricityPrice()));
  expect(field("Consumption").value).toBe("17");
  expect(field("Consumption").closest("div")?.textContent).toContain("kWh/100 km");
  expect(screen.getByText(/Price: ERSE's regulated tariff from 1 January 2027, with IEC and VAT\./)).toBeTruthy();
  expect(ERSE_TARIFFS.effectiveFrom).toBe("2027-01-01");
  // 300 km x 17 kWh/100 km = 51 kWh x 0.2153 EUR = 10.98 EUR.
  expect(text("trip-energy-used")).toBe("51.0 kWh");
  expect(text("trip-energy-cost")).toBe(eur(10.98));
  expect(screen.getByText("Electricity used")).toBeTruthy();

  fireEvent.click(within(screen.getByRole("group", { name: "Consumption presets" })).getByRole("button", { name: "21" }));
  expect(field("Consumption").value).toBe("21");

  // A typed price per kWh never carries over to litres.
  type("Price per kWh", "0.5");
  fireEvent.click(screen.getByRole("button", { name: "LPG" }));
  expect(Number(field("Price per litre").value)).toBe(latestFuelPrice("lpg"));
  expect(field("Consumption").value).toBe("8.5");
});

it("keeps a typed fuel price across fuels until it is reset to the dated average", () => {
  render(<TripCostCalculatorComp locale="pt" />);
  type("Preço por litro", "1,5");
  fireEvent.click(screen.getByRole("button", { name: "Gasolina 95" }));
  expect(field("Preço por litro").value).toBe("1,5");
  expect(screen.getByText("Preço: o que indicaste.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Usar a média da DGEG/ }));
  expect(Number(field("Preço por litro").value.replace(",", "."))).toBe(latestFuelPrice("gasoline95"));
});

it("counts empty tolls as none and asks for the travellers", () => {
  render(<TripCostCalculatorComp locale="en" />);
  type("Tolls for the whole trip", "");
  expect(field("Tolls for the whole trip").value).toBe("");
  expect(text("trip-tolls-total")).toBe(eur(0));
  type("Travellers, driver included", "");
  expect(screen.getByText("Check the highlighted fields to see the cost.")).toBeTruthy();
  expect(document.getElementById("trip-per-person")).toBeNull();
  type("Travellers, driver included", "2.5");
  expect(screen.getByText("Enter a whole number of people.")).toBeTruthy();
  fireEvent.click(within(screen.getByRole("group", { name: "Number of travellers" })).getByRole("button", { name: "4" }));
  expect(field("Travellers, driver included").value).toBe("4");
  expect(document.getElementById("trip-per-person")).toBeTruthy();
});
