import { describe, expect, it } from "vitest";
import {
  APPLIANCE_LIMITS,
  computeApplianceCost,
  labelPresetInput,
  labelUnit,
  labelUse,
  powerPresetInput,
  type ApplianceCostInput,
  type ApplianceCostResult,
} from "./applianceCost";
import {
  LABEL_CATEGORIES,
  LABEL_CATEGORY_DATA,
  LABEL_DERIVATIONS,
  POWER_PRESETS,
} from "./data/applianceLabels";
import { ERSE_TARIFFS } from "./data/erseTariffs";
import { regulatedElectricityPrice } from "./electricityTaxes";

const PRICE = 0.2153;
const cents = (value: number) => Math.round(value * 100) / 100;

function run(input: ApplianceCostInput): ApplianceCostResult {
  const outcome = computeApplianceCost(input);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
  return outcome.result;
}

describe("appliance cost, power mode", () => {
  it("costs a 2000 W heater 3 h a day, 7 days a week", () => {
    const result = run({ mode: "power", watts: 2000, hoursPerDay: 3, daysPerWeek: 7, price: PRICE });
    expect(result.period).toBe("session");
    // 2000 W x 3 h = 6 kWh a day; 365 days = 2190 kWh a year; 182.5 kWh a month.
    expect(result.perUse.kwh).toBeCloseTo(6, 10);
    expect(result.year.kwh).toBeCloseTo(2190, 10);
    expect(result.month.kwh).toBeCloseTo(182.5, 10);
    expect(cents(result.perUse.cost)).toBe(1.29);
    expect(cents(result.month.cost)).toBe(39.29);
    expect(cents(result.year.cost)).toBe(471.51);
  });

  it("counts only the days a week the appliance runs", () => {
    const result = run({ mode: "power", watts: 1000, hoursPerDay: 2, daysPerWeek: 3.5, price: 0.2 });
    // 2 kWh a day, half the days of a year: 365 kWh.
    expect(result.year.kwh).toBeCloseTo(365, 10);
    expect(result.year.cost).toBeCloseTo(73, 10);
  });

  it("costs nothing on zero hours or days, but needs a power and a price", () => {
    expect(run({ mode: "power", watts: 500, hoursPerDay: 0, daysPerWeek: 7, price: PRICE }).month.cost).toBe(0);
    expect(run({ mode: "power", watts: 500, hoursPerDay: 2, daysPerWeek: 0, price: PRICE }).year.kwh).toBe(0);
    expect(computeApplianceCost({ mode: "power", watts: 0, hoursPerDay: 2, daysPerWeek: 7, price: PRICE })).toEqual({ ok: false, errors: { watts: "zero" } });
    expect(computeApplianceCost({ mode: "power", watts: 500, hoursPerDay: 2, daysPerWeek: 7, price: 0 })).toEqual({ ok: false, errors: { price: "zero" } });
  });

  it("flags empty, negative and out-of-range fields", () => {
    const outcome = computeApplianceCost({ mode: "power", watts: NaN, hoursPerDay: 25, daysPerWeek: -1, price: APPLIANCE_LIMITS.price + 0.01 });
    expect(outcome).toEqual({ ok: false, errors: { watts: "required", hoursPerDay: "tooLarge", daysPerWeek: "negative", price: "tooLarge" } });
    expect(computeApplianceCost({ mode: "power", watts: 2000, hoursPerDay: 3, daysPerWeek: 8, price: PRICE })).toEqual({ ok: false, errors: { daysPerWeek: "tooLarge" } });
  });
});

describe("appliance cost, label mode", () => {
  it("reads a fridge's kWh a year as the whole year, every day", () => {
    const result = run({ mode: "label", category: "fridge", figure: 250, use: 0, price: PRICE });
    expect(result.period).toBe("day");
    expect(result.year.kwh).toBe(250);
    expect(result.month.kwh).toBeCloseTo(250 / 12, 10);
    expect(result.perUse.kwh).toBeCloseTo(250 / 365, 10);
    expect(cents(result.month.cost)).toBe(4.49);
    expect(cents(result.year.cost)).toBe(53.83);
    expect(cents(result.perUse.cost)).toBe(0.15);
  });

  it("ignores the use field for a fridge, even when it is empty", () => {
    expect(computeApplianceCost({ mode: "label", category: "fridge", figure: 250, use: NaN, price: PRICE }).ok).toBe(true);
  });

  it("reads a washing machine's kWh per 100 cycles at 4 cycles a week", () => {
    const result = run({ mode: "label", category: "washingMachine", figure: 50, use: 4, price: PRICE });
    expect(result.period).toBe("cycle");
    // 0.5 kWh a cycle x 4 a week x 365/7 weeks = 104.29 kWh a year.
    expect(result.perUse.kwh).toBe(0.5);
    expect(result.year.kwh).toBeCloseTo((0.5 * 4 * 365) / 7, 10);
    expect(result.month.kwh).toBeCloseTo((0.5 * 4 * 365) / 7 / 12, 10);
    expect(cents(result.perUse.cost)).toBe(0.11);
    expect(cents(result.month.cost)).toBe(1.87);
    expect(cents(result.year.cost)).toBe(22.45);
  });

  it.each(["dishwasher", "tumbleDryer"] as const)("reads a %s's label per 100 cycles too", (category) => {
    const result = run({ mode: "label", category, figure: 80, use: 2, price: 0.25 });
    expect(result.perUse).toEqual({ kwh: 0.8, cost: 0.2 });
    expect(result.year.kwh).toBeCloseTo((0.8 * 2 * 365) / 7, 10);
  });

  it("reads a TV's kWh per 1000 h at 4 hours a day", () => {
    const result = run({ mode: "label", category: "tv", figure: 80, use: 4, price: PRICE });
    expect(result.period).toBe("day");
    // 0.08 kWh an hour x 4 h = 0.32 kWh a day; 116.8 kWh a year.
    expect(result.perUse.kwh).toBeCloseTo(0.32, 10);
    expect(result.year.kwh).toBeCloseTo(116.8, 10);
    expect(result.month.kwh).toBeCloseTo(116.8 / 12, 10);
    expect(cents(result.perUse.cost)).toBe(0.07);
    expect(cents(result.month.cost)).toBe(2.1);
    expect(cents(result.year.cost)).toBe(25.15);
  });

  it("checks the label figure against its unit's limit and the use against its own", () => {
    expect(computeApplianceCost({ mode: "label", category: "fridge", figure: 5001, use: 0, price: PRICE })).toEqual({ ok: false, errors: { figure: "tooLarge" } });
    expect(computeApplianceCost({ mode: "label", category: "washingMachine", figure: 1001, use: 50, price: PRICE })).toEqual({ ok: false, errors: { figure: "tooLarge", use: "tooLarge" } });
    expect(computeApplianceCost({ mode: "label", category: "tv", figure: 80, use: 25, price: PRICE })).toEqual({ ok: false, errors: { use: "tooLarge" } });
    expect(computeApplianceCost({ mode: "label", category: "tv", figure: NaN, use: NaN, price: NaN })).toEqual({ ok: false, errors: { figure: "required", use: "required", price: "required" } });
  });
});

describe("label units and presets", () => {
  it("uses the unit each delegated regulation prints", () => {
    expect(Object.fromEntries(LABEL_CATEGORIES.map((category) => [category, [labelUnit(category), LABEL_CATEGORY_DATA[category].regulation]]))).toEqual({
      fridge: ["perYear", "2019/2016"],
      washingMachine: ["per100Cycles", "2019/2014"],
      dishwasher: ["per100Cycles", "2019/2017"],
      tumbleDryer: ["per100Cycles", "2023/2534"],
      tv: ["per1000Hours", "2019/2013"],
    });
    expect(LABEL_CATEGORIES.map(labelUse)).toEqual([null, "cyclesPerWeek", "cyclesPerWeek", "cyclesPerWeek", "hoursPerDay"]);
  });

  it("derives the washing machine and TV figures from the Commission's 2020 averages", () => {
    const { washingMachine, tv } = LABEL_DERIVATIONS;
    expect(Math.round((washingMachine.kwhPerYear / washingMachine.cyclesPerYear) * 100)).toBe(LABEL_CATEGORY_DATA.washingMachine.typical);
    const [w, h] = tv.aspect;
    const diagonalDm = (tv.diagonalInches * 2.54) / 10;
    const areaDm2 = (diagonalDm ** 2 * w * h) / (w ** 2 + h ** 2);
    expect(areaDm2).toBeCloseTo(83.4, 1);
    // W per dm2 x dm2 = W; W x 1000 h / 1000 = kWh per 1000 h.
    expect(Math.round(tv.wattsPerDm2 * areaDm2)).toBe(LABEL_CATEGORY_DATA.tv.typical);
  });

  it("starts every preset at a valid input and ERSE's regulated price", () => {
    for (const preset of POWER_PRESETS) {
      const input = powerPresetInput(preset);
      expect(input.price).toBe(regulatedElectricityPrice());
      expect(computeApplianceCost(input).ok).toBe(true);
    }
    for (const category of LABEL_CATEGORIES) {
      const input = labelPresetInput(category);
      expect(input.figure).toBe(LABEL_CATEGORY_DATA[category].typical);
      expect(computeApplianceCost(input).ok).toBe(true);
    }
    expect(powerPresetInput("heater")).toEqual({ mode: "power", watts: 2000, hoursPerDay: 3, daysPerWeek: 7, price: 0.2153 });
  });

  it("prices a kWh at ERSE's simple energy price plus IEC with 23% VAT", () => {
    const { energyPerKwh, iecPerKwh, vat } = ERSE_TARIFFS;
    expect(regulatedElectricityPrice()).toBe(Math.round((energyPerKwh.simple + iecPerKwh) * (1 + vat.standard) * 10_000) / 10_000);
    expect(regulatedElectricityPrice()).toBe(PRICE);
  });
});
