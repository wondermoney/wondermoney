import { ERSE_TARIFFS } from "./data/erseTariffs";
import { FUEL_PRICES, FUEL_PRICES_SOURCE, type FuelPriceRow } from "./data/fuelPrices";
import { regulatedElectricityPrice } from "./electricityTaxes";

export { FUEL_PRICES, FUEL_PRICES_SOURCE };

export const FUEL_TYPES = ["diesel", "gasoline95", "lpg"] as const;
export type FuelType = (typeof FUEL_TYPES)[number];
const COLUMN: Record<FuelType, 1 | 2 | 3> = { diesel: 1, gasoline95: 2, lpg: 3 };

export type DistancePeriod = "trip" | "week" | "month";

export const FUEL_COST_LIMITS = {
  distance: 100_000,
  consumption: 40,
  price: 10,
  tripsPerMonth: 1_000,
} as const;
const WEEKS_PER_MONTH = 52 / 12;

export type FuelCostInput = {
  fuel: FuelType;
  /** Kilometres in the period chosen below. */
  distance: number;
  period: DistancePeriod;
  /** Only used when the period is "trip". */
  tripsPerMonth: number;
  /** Litres per 100 km. */
  consumption: number;
  /** Euro per litre. */
  price: number;
};
export type FuelCostField = "distance" | "tripsPerMonth" | "consumption" | "price";
type FieldError = "required" | "negative" | "tooLarge" | "zero" | "notWhole";

/** Worked example: 800 km a month in a diesel car using 5.5 L/100 km, at the latest average. */
export function fuelCostExample(): FuelCostInput {
  return {
    fuel: "diesel",
    distance: 800,
    period: "month",
    tripsPerMonth: 20,
    consumption: 5.5,
    price: latestFuelPrice("diesel"),
  };
}

/** The newest price of a fuel, in euro per litre. */
export function latestFuelPrice(fuel: FuelType, rows: readonly FuelPriceRow[] = FUEL_PRICES): number {
  return rows[rows.length - 1][COLUMN[fuel]];
}

export type FuelPriceSummary = {
  fuel: FuelType;
  date: string;
  price: number;
  /** The price a week earlier (the previous row). */
  previousDate: string;
  previous: number;
  /** Euro per litre, latest minus a week earlier. */
  change: number;
  /** Percent. */
  changePercent: number;
};

/** Latest price per fuel with the week-on-week change. Needs at least two rows. */
export function fuelPriceSummaries(rows: readonly FuelPriceRow[] = FUEL_PRICES): FuelPriceSummary[] {
  if (rows.length < 2) throw new Error("Need two weeks of prices");
  const last = rows[rows.length - 1];
  const before = rows[rows.length - 2];
  return FUEL_TYPES.map((fuel) => {
    const price = last[COLUMN[fuel]];
    const previous = before[COLUMN[fuel]];
    return {
      fuel,
      date: last[0],
      price,
      previousDate: before[0],
      previous,
      change: Math.round((price - previous) * 1000) / 1000,
      changePercent: (price / previous - 1) * 100,
    };
  });
}

export type FuelSeriesPoint = {
  date: string;
  diesel: number;
  gasoline95: number;
  lpg: number;
};

export function fuelPriceSeries(rows: readonly FuelPriceRow[] = FUEL_PRICES): FuelSeriesPoint[] {
  return rows.map(([date, diesel, gasoline95, lpg]) => ({
    date,
    diesel,
    gasoline95,
    lpg,
  }));
}

export type FuelCostResult = {
  /** Kilometres driven in a month. */
  monthlyKm: number;
  monthlyLitres: number;
  /** Cost of the distance entered (a trip, a week or a month). */
  cost: number;
  litres: number;
  monthly: number;
  yearly: number;
  perKm: number;
  per100Km: number;
};

export type FuelCostOutcome =
  | { ok: true; result: FuelCostResult }
  | { ok: false; errors: Partial<Record<FuelCostField, FieldError>> };

const cents = (value: number) => Math.round(value * 100) / 100;

/** The cost only needs the distance, consumption and price: the fuel just picks the default price. */
export function computeFuelCost(input: Omit<FuelCostInput, "fuel">): FuelCostOutcome {
  const errors: Partial<Record<FuelCostField, FieldError>> = {};
  const check = (field: FuelCostField, { allowZero }: { allowZero: boolean }) => {
    const value = input[field];
    if (!Number.isFinite(value)) errors[field] = "required";
    else if (value < 0) errors[field] = "negative";
    else if (value === 0 && !allowZero) errors[field] = "zero";
    else if (value > FUEL_COST_LIMITS[field]) errors[field] = "tooLarge";
  };
  check("distance", { allowZero: true });
  check("consumption", { allowZero: false });
  check("price", { allowZero: false });
  if (input.period === "trip") {
    check("tripsPerMonth", { allowZero: true });
    if (!errors.tripsPerMonth && !Number.isInteger(input.tripsPerMonth)) errors.tripsPerMonth = "notWhole";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const monthlyKm =
    input.period === "month"
      ? input.distance
      : input.period === "week"
        ? input.distance * WEEKS_PER_MONTH
        : input.distance * input.tripsPerMonth;
  const litres = (input.distance * input.consumption) / 100;
  const monthlyLitres = (monthlyKm * input.consumption) / 100;
  const monthly = cents(monthlyLitres * input.price);
  return {
    ok: true,
    result: {
      monthlyKm,
      monthlyLitres,
      cost: cents(litres * input.price),
      litres,
      monthly,
      yearly: cents(monthlyLitres * input.price * 12),
      perKm: (input.consumption / 100) * input.price,
      per100Km: cents(input.consumption * input.price),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Trip cost: one trip's fuel or electricity, its tolls and each traveller's share. The energy
// cost is computeFuelCost's own trip figure, so both pages cost a distance the same way.

export const TRIP_ENERGIES = [...FUEL_TYPES, "electric"] as const;
export type TripEnergy = (typeof TRIP_ENERGIES)[number];

export const TRIP_COST_LIMITS = {
  /** Kilometres one way: half the shared limit, so a return trip stays within it. */
  distance: FUEL_COST_LIMITS.distance / 2,
  /** Litres or kWh per 100 km. */
  consumption: FUEL_COST_LIMITS.consumption,
  /** Euro per litre or per kWh. */
  price: FUEL_COST_LIMITS.price,
  /** Euro, for the whole trip. */
  tolls: 10_000,
  /** People in the car, driver included: a passenger car seats at most nine. */
  travellers: 9,
} as const;

/**
 * The toll operators' own calculators, linked beside the tolls field: Via Verde's, and
 * Infraestruturas de Portugal's (the one its Portugal Tolls site links). Tolls are typed by
 * hand, never estimated here.
 */
export const TOLL_CALCULATORS = [
  { key: "viaVerde", url: "https://www.viaverde.pt/particulares/ferramentas/calculador-de-portagens" },
  { key: "ip", url: "https://portagens.infraestruturasdeportugal.pt/" },
] as const;
/** When both links were last opened and found to be the operators' toll calculators. */
export const TOLL_CALCULATORS_CHECKED = "2026-12-03";

/** What the consumption and the price are counted in: litres, or kWh for an electric car. */
export function tripEnergyUnit(energy: TripEnergy): "L" | "kWh" {
  return energy === "electric" ? "kWh" : "L";
}

/** One-tap consumption presets per energy, L/100 km or kWh/100 km; the middle one is the default. */
export const TRIP_CONSUMPTION_PRESETS: Readonly<Record<TripEnergy, readonly [number, number, number]>> = {
  diesel: [4.5, 5.5, 7],
  gasoline95: [5.5, 6.5, 8],
  lpg: [7, 8.5, 10],
  electric: [14, 17, 21],
};

export type TripPriceDefault = {
  /** Euro per litre (DGEG's latest daily average) or per kWh (ERSE's regulated price). */
  price: number;
  /** The day the price is from: DGEG's date, or the day ERSE's prices took effect. */
  date: string;
  source: "dgeg" | "erse";
};

/** The price a trip starts with for an energy, and the dated source it comes from. */
export function tripDefaultPrice(energy: TripEnergy, rows: readonly FuelPriceRow[] = FUEL_PRICES): TripPriceDefault {
  if (energy === "electric") {
    return { price: regulatedElectricityPrice(), date: ERSE_TARIFFS.effectiveFrom, source: "erse" };
  }
  return { price: latestFuelPrice(energy, rows), date: rows[rows.length - 1][0], source: "dgeg" };
}

export type TripCostInput = {
  energy: TripEnergy;
  /** Kilometres one way. */
  distance: number;
  /** There and back: the distance driven, so the energy, doubles. The tolls do not. */
  returnTrip: boolean;
  /** Litres or kWh per 100 km. */
  consumption: number;
  /** Euro per litre or per kWh. */
  price: number;
  /** Euro for the whole trip, as entered; empty (NaN) counts as none. */
  tolls: number;
  /** People sharing the cost, the driver included. */
  travellers: number;
};
export type TripCostField = "distance" | "consumption" | "price" | "tolls" | "travellers";
export type TripCostError = FieldError;

/** A one-way diesel trip of 300 km for one person, at DGEG's latest average. */
export function tripCostExample(): TripCostInput {
  return {
    energy: "diesel",
    distance: 300,
    returnTrip: false,
    consumption: TRIP_CONSUMPTION_PRESETS.diesel[1],
    price: tripDefaultPrice("diesel").price,
    tolls: 0,
    travellers: 1,
  };
}

/**
 * Splits an amount in euro into `people` shares that add up to it exactly: everyone pays the
 * whole cents of the amount divided by `people`, and the cents left over go one each to the
 * first shares. Largest share first; no two shares differ by more than a cent.
 */
export function splitEvenly(total: number, people: number): number[] {
  const totalCents = Math.round(total * 100);
  const base = Math.floor(totalCents / people);
  const leftover = totalCents - base * people;
  return Array.from({ length: people }, (_, index) => (base + (index < leftover ? 1 : 0)) / 100);
}

export type TripCostResult = {
  /** Kilometres driven: the one-way distance, twice on a return trip. */
  distance: number;
  /** Litres or kWh used. */
  energyUsed: number;
  /** Euro, to the cent. */
  energyCost: number;
  tolls: number;
  total: number;
  /** The total divided by the travellers, to the nearest cent. */
  perPerson: number;
  /** What each traveller pays, largest first; they add up to the total. */
  shares: number[];
  /** Every share is the same. */
  even: boolean;
};

export type TripCostOutcome =
  | { ok: true; result: TripCostResult }
  | { ok: false; errors: Partial<Record<TripCostField, TripCostError>> };

export function computeTripCost(input: TripCostInput): TripCostOutcome {
  const distance = input.returnTrip ? input.distance * 2 : input.distance;
  const energy = computeFuelCost({
    distance,
    period: "trip",
    tripsPerMonth: 1,
    consumption: input.consumption,
    price: input.price,
  });
  const errors: Partial<Record<TripCostField, TripCostError>> = {};
  if (!energy.ok) {
    for (const field of ["distance", "consumption", "price"] as const) {
      if (energy.errors[field]) errors[field] = energy.errors[field];
    }
  }
  if (!errors.distance && input.distance > TRIP_COST_LIMITS.distance) errors.distance = "tooLarge";
  const tolls = Number.isNaN(input.tolls) ? 0 : input.tolls;
  if (!Number.isFinite(tolls)) errors.tolls = "required";
  else if (tolls < 0) errors.tolls = "negative";
  else if (tolls > TRIP_COST_LIMITS.tolls) errors.tolls = "tooLarge";
  if (!Number.isFinite(input.travellers)) errors.travellers = "required";
  else if (input.travellers < 0) errors.travellers = "negative";
  else if (input.travellers === 0) errors.travellers = "zero";
  else if (!Number.isInteger(input.travellers)) errors.travellers = "notWhole";
  else if (input.travellers > TRIP_COST_LIMITS.travellers) errors.travellers = "tooLarge";
  if (!energy.ok || Object.keys(errors).length > 0) return { ok: false, errors };

  const energyCost = energy.result.cost;
  const energyUsed = energy.result.litres;
  const totalCents = Math.round(energyCost * 100) + Math.round(tolls * 100);
  const total = totalCents / 100;
  const shares = splitEvenly(total, input.travellers);
  return {
    ok: true,
    result: {
      distance,
      energyUsed,
      energyCost,
      tolls: Math.round(tolls * 100) / 100,
      total,
      perPerson: Math.round(totalCents / input.travellers) / 100,
      shares,
      even: shares[0] === shares[shares.length - 1],
    },
  };
}
