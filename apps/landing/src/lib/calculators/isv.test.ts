import { describe, expect, it } from "vitest";
import {
  ISV_IMPORT_EXAMPLE,
  ISV_IMPORT_EXAMPLE_DAY,
  ISV_NEW_PETROL_EXAMPLE,
  addMonths,
  ageBandOn,
  computeIsv,
  type IsvInput,
  type IsvResult,
} from "./isv";

const DAY = "2026-12-03";

function isv(patch: Partial<IsvInput>, day = DAY): IsvResult {
  const calculation = computeIsv({ ...ISV_NEW_PETROL_EXAMPLE, ...patch }, day);
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
}

/** The itemised parts always add up to the total. */
function parts(result: IsvResult): number {
  const cents = [result.enginePart, result.co2Part, result.rateReduction, result.dieselSurcharge, result.ageReduction, result.minimumTopUp]
    .reduce((sum, value) => sum + Math.round(value * 100), 0);
  return cents / 100;
}

const DIESEL: Partial<IsvInput> = { fuel: "diesel", cc: 1598, co2: 120 };
const PHEV: Partial<IsvInput> = { powertrain: "phev", cc: 1498, co2: 30, electricRangeKm: 60 };

describe("ISV, Tabela A (art. 7.º)", () => {
  it("matches the worked check: a new petrol car, 1 498 cm³ and 130 g/km WLTP, pays €2 274,83", () => {
    const result = isv({});
    expect(result).toEqual(expect.objectContaining({ enginePart: 2208.9, co2Part: 65.93, tableA: 2274.83, total: 2274.83 }));
    expect(result).toEqual(expect.objectContaining({ dieselSurcharge: 0, rateReduction: 0, ageReduction: 0, minimumTopUp: 0, ageBand: null }));
    expect(parts(result)).toBe(result.total);
  });

  it("uses the engine size bands up to 1 000 and up to 1 250 cm³", () => {
    expect(isv({ cc: 1000 }).enginePart).toBe(240.97);
    expect(isv({ cc: 1250 }).enginePart).toBe(624.31);
    expect(isv({ cc: 1251 }).enginePart).toBe(823.23);
  });

  it("reads the NEDC tables for a car tested under NEDC", () => {
    expect(isv({ standard: "nedc", co2: 130 }).co2Part).toBe(928.86);
    expect(isv({ standard: "nedc", fuel: "diesel", co2: 130 }).co2Part).toBe(3919.98);
  });

  it("deducts a negative CO2 part from the engine part", () => {
    const result = isv({ co2: 95 });
    expect(result.co2Part).toBe(-1.22);
    expect(result.total).toBe(2207.68);
  });
});

describe("ISV, diesel particle surcharge (art. 7.º, n.º 3)", () => {
  it("adds €500 to a diesel car", () => {
    const result = isv(DIESEL);
    expect(result).toEqual(expect.objectContaining({ enginePart: 2769.9, co2Part: 369.01, dieselSurcharge: 500, total: 3638.91 }));
  });

  it("leaves it out when the particles are below 0,001 g/km", () => {
    const result = isv({ ...DIESEL, lowParticles: true });
    expect(result).toEqual(expect.objectContaining({ dieselSurcharge: 0, total: 3138.91 }));
  });

  it("never applies to petrol", () => {
    expect(isv({ lowParticles: false }).dieselSurcharge).toBe(0);
  });
});

describe("ISV, intermediate rates (art. 8.º)", () => {
  it("charges a plug-in hybrid with 50 km or more and under 50 g/km 25% of Tabela A", () => {
    const result = isv(PHEV);
    expect(result.tableA).toBe(2179.08);
    expect(result.rate).toEqual({ kind: "applied", rule: "phev", percent: 25 });
    expect(result).toEqual(expect.objectContaining({ rateReduction: -1634.31, total: 544.77 }));
    expect(isv({ ...PHEV, electricRangeKm: 50 }).total).toBe(544.77);
    expect(parts(result)).toBe(result.total);
  });

  it("charges the full tax when the range or the emissions fail", () => {
    const shortRange = isv({ ...PHEV, electricRangeKm: 49 });
    expect(shortRange.rate).toEqual({ kind: "notMet", powertrain: "phev" });
    expect(shortRange.total).toBe(2179.08);
    const tooMuchCo2 = isv({ ...PHEV, co2: 60 });
    expect(tooMuchCo2.rate).toEqual({ kind: "notMet", powertrain: "phev" });
    expect(tooMuchCo2.total).toBe(2192.28);
  });

  it("accepts up to 79 g/km for a Euro 6e-bis plug-in hybrid (Lei n.º 73-A/2025)", () => {
    const result = isv({ ...PHEV, co2: 60, euro6eBis: true });
    expect(result.rate).toEqual({ kind: "applied", rule: "phevEuro6eBis", percent: 25 });
    expect(result.total).toBe(548.07);
    expect(isv({ ...PHEV, co2: 80, euro6eBis: true }).rate.kind).toBe("notMet");
  });

  it("charges a hybrid 60% only above 50 km and under 50 g/km, with no Euro 6e-bis threshold", () => {
    const hybrid = { powertrain: "hybrid", cc: 1498, co2: 45, electricRangeKm: 51 } as const;
    const result = isv(hybrid);
    expect(result.rate).toEqual({ kind: "applied", rule: "hybrid", percent: 60 });
    expect(result.total).toBe(1311.41);
    expect(isv({ ...hybrid, electricRangeKm: 50 }).rate).toEqual({ kind: "notMet", powertrain: "hybrid" });
    expect(isv({ ...hybrid, co2: 60, euro6eBis: true }).rate.kind).toBe("notMet");
  });

  it("adds the diesel surcharge after the rate, in full", () => {
    const result = isv({ ...PHEV, fuel: "diesel", co2: 40 });
    expect(result.rate.kind).toBe("applied");
    expect(result.dieselSurcharge).toBe(500);
    expect(result).toEqual(expect.objectContaining({ tableA: 2266.2, rateReduction: -1699.65, total: 1066.55 }));
    expect(parts(result)).toBe(result.total);
  });

  it("charges a natural gas car 40% on the petrol CO2 rates, with no diesel surcharge", () => {
    const result = isv({ powertrain: "naturalGas", fuel: "diesel", cc: 1395, co2: 110 });
    expect(result.co2Part).toBe(5.38);
    expect(result.rate).toEqual({ kind: "applied", rule: "naturalGas", percent: 40 });
    expect(result).toEqual(expect.objectContaining({ dieselSurcharge: 0, total: 654.58 }));
  });

  it("gives an EU plug-in hybrid first registered in 2015 to 2020 the 25% rate from 25 km (art. 8.º, n.º 1, e))", () => {
    const older = { scenario: "euImport", powertrain: "phev", cc: 1395, co2: 45, standard: "nedc", electricRangeKm: 30, firstRegistration: "2019-05-10" } as const;
    const result = isv(older);
    expect(result.rate).toEqual({ kind: "applied", rule: "phevEu2015To2020", percent: 25 });
    expect(result.ageBand?.percent).toBe(65);
    expect(result.total).toBe(123.55);
    expect(isv({ ...older, firstRegistration: "2021-01-01" }).rate.kind).toBe("notMet");
    expect(isv({ ...older, electricRangeKm: 24 }).rate.kind).toBe("notMet");
    expect(isv({ ...older, scenario: "new" }).rate.kind).toBe("notMet");
  });
});

describe("ISV, EU import age reduction (art. 11.º, Tabela D)", () => {
  it("takes 52% off the whole tax, surcharge included, for a car of 5 years and 6 months", () => {
    const result = isv(ISV_IMPORT_EXAMPLE, ISV_IMPORT_EXAMPLE_DAY);
    expect(result.ageBand).toEqual({ index: 5, fromYears: 5, toYears: 6, percent: 52 });
    expect(result).toEqual(expect.objectContaining({ dieselSurcharge: 500, ageReduction: -1892.23, total: 1746.68 }));
    expect(result.nextBand).toEqual({ date: "2027-06-16", percent: 60 });
    expect(parts(result)).toBe(result.total);
  });

  it("moves to the next band the day after the anniversary", () => {
    expect(isv(ISV_IMPORT_EXAMPLE, "2027-06-15").ageBand?.percent).toBe(52);
    const older = isv(ISV_IMPORT_EXAMPLE, "2027-06-16");
    expect(older.ageBand).toEqual({ index: 6, fromYears: 6, toYears: 7, percent: 60 });
    expect(older).toEqual(expect.objectContaining({ ageReduction: -2183.35, total: 1455.56 }));
  });

  it("starts at 10% and ends at 80% with no next band", () => {
    expect(ageBandOn("2026-06-01", DAY)).toEqual({ band: { index: 0, fromYears: 0, toYears: 1, percent: 10 }, nextBand: { date: "2027-06-02", percent: 20 } });
    expect(ageBandOn("2016-12-03", DAY).band.percent).toBe(75);
    expect(ageBandOn("2016-12-02", DAY)).toEqual({ band: { index: 10, fromYears: 10, toYears: null, percent: 80 }, nextBand: null });
  });

  it("counts a 29 February registration a year older on 28 February", () => {
    expect(addMonths("2020-02-29", 12)).toBe("2021-02-28");
    expect(addMonths("2021-08-31", -66)).toBe("2016-02-29");
    expect(ageBandOn("2020-02-29", "2021-02-28").band.percent).toBe(10);
    expect(ageBandOn("2020-02-29", "2021-03-01").band.percent).toBe(20);
  });

  it("does not reduce a new car", () => {
    expect(isv({ ...ISV_IMPORT_EXAMPLE, scenario: "new" }).ageBand).toBeNull();
  });
});

describe("ISV, €100 minimum (art. 7.º, n.º 4)", () => {
  it("raises a small new car to €100", () => {
    const result = isv({ cc: 800, co2: 100 });
    expect(result.tableA).toBe(23.95);
    expect(result).toEqual(expect.objectContaining({ minimumTopUp: 76.05, total: 100 }));
    expect(parts(result)).toBe(result.total);
  });

  it("applies after the age reduction", () => {
    const result = isv({ scenario: "euImport", cc: 999, co2: 95, firstRegistration: "2012-01-01" });
    expect(result.tableA).toBe(238.66);
    expect(result).toEqual(expect.objectContaining({ ageReduction: -190.93, minimumTopUp: 52.27, total: 100 }));
  });

  it("leaves a Tabela A tax at or below zero unreduced, then lifts it to €100", () => {
    const result = isv({ powertrain: "phev", cc: 700, co2: 20, electricRangeKm: 60 });
    expect(result.tableA).toBeLessThan(0);
    expect(result.rateReduction).toBe(0);
    expect(result.total).toBe(100);
    expect(parts(result)).toBe(result.total);
  });
});

describe("ISV, from 2026 to 2027", () => {
  it("is the same on 31 December 2026 and 1 January 2027: the 2027 budget changes only art. 54.º", () => {
    for (const patch of [{}, DIESEL, PHEV]) {
      expect(isv(patch, "2027-01-01")).toEqual(isv(patch, "2026-12-31"));
    }
    const imported = (day: string) => {
      const calculation = computeIsv(ISV_IMPORT_EXAMPLE, day);
      return calculation.ok && calculation.result.total;
    };
    expect(imported("2027-01-01")).toBe(imported("2026-12-31"));
  });
});

describe("ISV, electric cars and the budget", () => {
  it("charges an electric car nothing: it is outside the tax (art. 2.º, n.º 2, a))", () => {
    const result = isv({ powertrain: "electric", cc: Number.NaN, co2: Number.NaN, scenario: "euImport", firstRegistration: "" });
    expect(result).toEqual(expect.objectContaining({ exempt: true, total: 0, minimumTopUp: 0, ageBand: null }));
  });

  it("adds the purchase price when given", () => {
    expect(isv({ purchasePrice: 20000 })).toEqual(expect.objectContaining({ purchasePrice: 20000, budget: 22274.83 }));
    expect(isv({ powertrain: "electric", purchasePrice: 30000 }).budget).toBe(30000);
    expect(isv({}).budget).toBeNull();
  });
});

describe("ISV, validation", () => {
  it("names each field it cannot use", () => {
    const calculation = computeIsv(
      { ...ISV_NEW_PETROL_EXAMPLE, scenario: "euImport", powertrain: "phev", cc: 0, co2: Number.NaN, electricRangeKm: -1, firstRegistration: "2027-01-01", purchasePrice: -5 },
      DAY,
    );
    expect(calculation).toEqual({
      ok: false,
      errors: { cc: "zero", co2: "required", electricRangeKm: "negative", firstRegistration: "future", purchasePrice: "negative" },
    });
  });

  it("rejects a missing, invalid or too early registration date", () => {
    const error = (firstRegistration: string) => {
      const calculation = computeIsv({ ...ISV_IMPORT_EXAMPLE, firstRegistration }, DAY);
      return calculation.ok ? undefined : calculation.errors.firstRegistration;
    };
    expect(error("")).toBe("required");
    expect(error("2021-02-30")).toBe("invalid");
    expect(error("1969-12-31")).toBe("tooEarly");
  });
});
