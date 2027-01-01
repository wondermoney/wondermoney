import { describe, expect, it } from "vitest";
import { ERSE_TARIFFS } from "./data/erseTariffs";
import { FUEL_PRICES_SOURCE, type FuelPriceRow } from "./data/fuelPrices";
import { regulatedElectricityPrice } from "./electricityTaxes";
import {
  TRIP_CONSUMPTION_PRESETS,
  TRIP_COST_LIMITS,
  TRIP_ENERGIES,
  computeTripCost,
  latestFuelPrice,
  splitEvenly,
  tripCostExample,
  tripDefaultPrice,
  tripEnergyUnit,
  type TripCostInput,
} from "./fuelCost";

const base: TripCostInput = {
  energy: "diesel",
  distance: 300,
  returnTrip: false,
  consumption: 6,
  price: 2,
  tolls: 20,
  travellers: 1,
};
const ok = (input: TripCostInput) => {
  const outcome = computeTripCost(input);
  if (!outcome.ok) throw new Error(`invalid: ${JSON.stringify(outcome.errors)}`);
  return outcome.result;
};
const sum = (values: readonly number[]) => Math.round(values.reduce((total, value) => total + value * 100, 0)) / 100;

describe("computeTripCost", () => {
  it("costs the one-way distance's fuel and adds the tolls", () => {
    // 300 km x 6 L/100 km = 18 L x 2 EUR = 36 EUR, plus 20 EUR of tolls.
    expect(ok(base)).toMatchObject({ distance: 300, energyUsed: 18, energyCost: 36, tolls: 20, total: 56, perPerson: 56 });
  });

  it("doubles the fuel on a return trip but never the tolls", () => {
    const oneWay = ok(base);
    const back = ok({ ...base, returnTrip: true });
    expect(back.distance).toBe(600);
    expect(back.energyUsed).toBe(36);
    expect(back.energyCost).toBe(oneWay.energyCost * 2);
    expect(back.tolls).toBe(oneWay.tolls);
    expect(back.total).toBe(92);
  });

  it("splits the total so the shares add up to it, the leftover cents one each", () => {
    // 300 km x 5.5 L/100 km x 1.882 EUR = 31.053 -> 31.05 EUR, + 7.40 EUR tolls = 38.45 EUR for 3.
    const result = ok({ ...base, consumption: 5.5, price: 1.882, tolls: 7.4, travellers: 3 });
    expect(result.total).toBe(38.45);
    expect(result.shares).toEqual([12.82, 12.82, 12.81]);
    expect(sum(result.shares)).toBe(result.total);
    // The nearest cent of 38.45 / 3 = 12.8166...
    expect(result.perPerson).toBe(12.82);
    expect(result.even).toBe(false);
  });

  it("marks an even split", () => {
    const result = ok({ ...base, travellers: 4 });
    expect(result.shares).toEqual([14, 14, 14, 14]);
    expect(result.even).toBe(true);
  });

  it("costs an electric trip in kWh at the price per kWh", () => {
    // 250 km x 17 kWh/100 km = 42.5 kWh x 0.2117 EUR = 8.997... -> 9.00 EUR.
    const result = ok({ ...base, energy: "electric", distance: 250, consumption: 17, price: 0.2117, tolls: 0, travellers: 2 });
    expect(result.energyUsed).toBeCloseTo(42.5, 9);
    expect(result.energyCost).toBe(9);
    expect(result.shares).toEqual([4.5, 4.5]);
  });

  it("counts empty tolls as none, and needs at least one whole traveller", () => {
    expect(ok({ ...base, tolls: NaN }).tolls).toBe(0);
    expect(computeTripCost({ ...base, travellers: NaN })).toEqual({ ok: false, errors: { travellers: "required" } });
    expect(computeTripCost({ ...base, travellers: 0 })).toEqual({ ok: false, errors: { travellers: "zero" } });
    expect(computeTripCost({ ...base, travellers: 2.5 })).toEqual({ ok: false, errors: { travellers: "notWhole" } });
    expect(computeTripCost({ ...base, travellers: TRIP_COST_LIMITS.travellers + 1 })).toEqual({
      ok: false,
      errors: { travellers: "tooLarge" },
    });
  });

  it("names every problem with the shared fuel checks and never returns a result for bad input", () => {
    expect(computeTripCost({ ...base, distance: NaN, consumption: 0, price: -1, tolls: -3 })).toEqual({
      ok: false,
      errors: { distance: "required", consumption: "zero", price: "negative", tolls: "negative" },
    });
    expect(computeTripCost({ ...base, tolls: TRIP_COST_LIMITS.tolls + 1 })).toEqual({ ok: false, errors: { tolls: "tooLarge" } });
    expect(computeTripCost({ ...base, consumption: TRIP_COST_LIMITS.consumption + 1 })).toEqual({
      ok: false,
      errors: { consumption: "tooLarge" },
    });
  });

  it("limits the one-way distance, so a return trip stays within the shared fuel cost limit", () => {
    expect(ok({ ...base, distance: TRIP_COST_LIMITS.distance, returnTrip: true }).distance).toBe(2 * TRIP_COST_LIMITS.distance);
    expect(computeTripCost({ ...base, distance: TRIP_COST_LIMITS.distance + 1 })).toEqual({ ok: false, errors: { distance: "tooLarge" } });
  });

  it("costs only the tolls when the distance is zero", () => {
    expect(ok({ ...base, distance: 0, travellers: 2 })).toMatchObject({ energyCost: 0, total: 20, shares: [10, 10] });
  });
});

describe("splitEvenly", () => {
  it("gives the leftover cents to the first shares, one cent each", () => {
    expect(splitEvenly(10, 3)).toEqual([3.34, 3.33, 3.33]);
    expect(splitEvenly(0.05, 3)).toEqual([0.02, 0.02, 0.01]);
    expect(splitEvenly(100.01, 2)).toEqual([50.01, 50]);
  });

  it("always adds up to the total", () => {
    for (const total of [0, 0.01, 1.99, 38.45, 123.45, 999.99]) {
      for (let people = 1; people <= TRIP_COST_LIMITS.travellers; people += 1) {
        const shares = splitEvenly(total, people);
        expect(shares).toHaveLength(people);
        expect(sum(shares)).toBe(total);
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(0.0100001);
      }
    }
  });
});

describe("energy units and prices", () => {
  it("switches the unit to kWh for electric and litres for the fuels", () => {
    expect(TRIP_ENERGIES).toEqual(["diesel", "gasoline95", "lpg", "electric"]);
    expect(tripEnergyUnit("electric")).toBe("kWh");
    for (const fuel of ["diesel", "gasoline95", "lpg"] as const) expect(tripEnergyUnit(fuel)).toBe("L");
    expect(TRIP_CONSUMPTION_PRESETS.electric.every((value) => value >= 12)).toBe(true);
    for (const energy of TRIP_ENERGIES) expect(TRIP_CONSUMPTION_PRESETS[energy]).toHaveLength(3);
  });

  it("pre-fills a fuel with DGEG's latest dated average", () => {
    for (const fuel of ["diesel", "gasoline95", "lpg"] as const) {
      expect(tripDefaultPrice(fuel)).toEqual({ price: latestFuelPrice(fuel), date: FUEL_PRICES_SOURCE.asOf, source: "dgeg" });
    }
    const rows: FuelPriceRow[] = [
      ["2026-11-04", 2.0, 1.9, 1.0],
      ["2026-11-11", 2.1, 1.8, 0.9],
    ];
    expect(tripDefaultPrice("lpg", rows)).toEqual({ price: 0.9, date: "2026-11-11", source: "dgeg" });
  });

  it("pre-fills electric with ERSE's regulated simple energy price plus IEC and 23% VAT", () => {
    const { energyPerKwh, iecPerKwh, vat } = ERSE_TARIFFS;
    expect(regulatedElectricityPrice()).toBe(Math.round((energyPerKwh.simple + iecPerKwh) * (1 + vat.standard) * 10_000) / 10_000);
    // (0.174 + 0.001) x 1.23 = 0.21525 EUR/kWh.
    expect(regulatedElectricityPrice()).toBe(0.2153);
    expect(tripDefaultPrice("electric")).toEqual({ price: 0.2153, date: ERSE_TARIFFS.effectiveFrom, source: "erse" });
  });

  it("starts the example at one traveller with the latest diesel average", () => {
    const example = tripCostExample();
    expect(example).toMatchObject({ energy: "diesel", travellers: 1, returnTrip: false, price: latestFuelPrice("diesel") });
    expect(TRIP_CONSUMPTION_PRESETS.diesel).toContain(example.consumption);
    expect(computeTripCost(example).ok).toBe(true);
  });
});
