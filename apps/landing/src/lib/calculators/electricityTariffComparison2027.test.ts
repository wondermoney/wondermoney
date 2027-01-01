import { describe, expect, it } from "vitest";
import { ERSE_TARIFFS } from "./data/erseTariffs";
import type { ElectricityOffer } from "./electricityOfferTypes";
import { compareElectricityOffers, type TariffComparisonInput } from "./electricityTariffComparison";
import { FIXTURE_OFFERS } from "./electricityTariffComparison.fixtures";

/**
 * The tariffs in force since 1 January 2027 (data/erseTariffs.ts), against ERSE's simulator as it
 * answered on 2027-01-01 to the requests described in electricityTariffComparison.fixtures.ts. The
 * prices are the ones it showed, and ERSE's export of the same day has. The many readings of 2026 and
 * the rules they check are in electricityTariffComparison.test.ts.
 */
const at = (id: string, prices: ElectricityOffer["prices"]): ElectricityOffer => ({ ...FIXTURE_OFFERS.find((o) => o.id === id)!, prices });
const regulated = (powerPerDay: number, energy = 0.174) => ({
  simple: { powerPerDay, energy },
  biHourly: { powerPerDay, offValley: 0.2064, valley: 0.1181 },
});
const TUR = at("TUR", {
  2.3: regulated(0.1527, 0.1716),
  3.45: regulated(0.1981),
  6.9: regulated(0.372),
  10.35: regulated(0.5468),
  13.8: regulated(0.7216),
});
const EDP = at("EDPC_14", { 3.45: { simple: { powerPerDay: 0.2593, energy: 0.1877 } } });
const GOLD = at("GOLD_08", { 3.45: { simple: { powerPerDay: 0.2954, energy: 0.1303218 } } });

type Kwh = { simple: number } | { offValley: number; valley: number };
/** ERSE's annual figures, EUR: networks, energy, taxes and VAT, discounts, total. */
type Erse = [network: number, energy: number, taxes: number, discounts: number, total: number];
const READINGS: [name: string, offer: ElectricityOffer, power: TariffComparisonInput["contractedPower"], kwh: Kwh, more: Partial<TariffComparisonInput>, erse: Erse][] = [
  ["consumer 1, regulated", TUR, 3.45, { offValley: 1140, valley: 760 }, {}, [139.89, 257.47, 64.68, 0, 462.04]],
  ["consumer 2, regulated", TUR, 6.9, { offValley: 3000, valley: 2000 }, {}, [330.81, 660.37, 199.61, 0, 1190.79]],
  ["consumer 3, regulated", TUR, 13.8, { offValley: 6540, valley: 4360 }, {}, [699.92, 1428.24, 539.13, 0, 2667.29]],
  ["EDP, new client 100 EUR", EDP, 3.45, { simple: 1900 }, { newClient: true }, [145.89, 305.38, 53.02, -81.3, 422.99]],
  ["Goldenergy, new client 30 EUR", GOLD, 3.45, { simple: 1900 }, { newClient: true }, [145.89, 209.54, 62.6, -24.39, 393.64]],
  ["399 kWh, no CAV", TUR, 3.45, { simple: 399 }, {}, [77.29, 64.44, 11.25, 0, 152.98]],
  ["400 kWh, CAV", TUR, 3.45, { simple: 400 }, {}, [77.34, 64.57, 47.51, 0, 189.42]],
  ["1 900 kWh", TUR, 3.45, { simple: 1900 }, {}, [145.89, 257.02, 65.02, 0, 467.93]],
  ["2 434 kWh, one above the reduced VAT", TUR, 3.45, { simple: 2434 }, {}, [170.29, 325.53, 71.28, 0, 567.1]],
  ["3 000 kWh, large family", TUR, 3.45, { simple: 3000 }, { largeFamily: true }, [196.16, 398.15, 77.85, 0, 672.16]],
  ["2,3 kVA", TUR, 2.3, { simple: 1900 }, {}, [126.21, 255.57, 64.28, 0, 446.06]],
  ["6,9 kVA, 5 000 kWh", TUR, 6.9, { simple: 5000 }, {}, [346.61, 659.17, 201.76, 0, 1207.54]],
  ["10,35 kVA", TUR, 10.35, { simple: 1900 }, {}, [264, 266.18, 160.53, 0, 690.71]],
  ["social tariff, 3,45 kVA", TUR, 3.45, { simple: 1900 }, { socialTariff: true }, [10.93, 257.02, 31.05, 0, 299]],
  ["social tariff, 6,9 kVA, 5 000 kWh", TUR, 6.9, { simple: 5000 }, { socialTariff: true }, [16.77, 659.17, 116.86, 0, 792.8]],
  ["social tariff, EDP", EDP, 3.45, { simple: 1900 }, { socialTariff: true, newClient: true }, [10.93, 305.38, 19.05, -81.3, 254.06]],
];

describe("the 2027 tariffs against ERSE's simulator (read on 2027-01-01)", () => {
  it("apply from 1 January 2027", () => {
    expect(ERSE_TARIFFS.effectiveFrom).toBe("2027-01-01");
  });

  it.each(READINGS)("%s", (_name, offer, contractedPower, kwh, more, [network, energy, , discounts, total]) => {
    const [offValley, valley] = "simple" in kwh ? [kwh.simple, 0] : [kwh.offValley, kwh.valley];
    const cycle = { biHourly: { offValley, valley }, triHourly: { peak: 0, shoulder: offValley, valley } };
    const outcome = compareElectricityOffers([offer], {
      contractedPower,
      kwh: { days: 365, simple: { energy: offValley + valley }, daily: cycle, weekly: cycle },
      cycle: "daily",
      options: ["simple" in kwh ? "simple" : "biHourly"],
      socialTariff: false,
      largeFamily: false,
      newClient: false,
      includeRefunds: false,
      includeConditioned: true,
      ...more,
    });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    expect(outcome.result.results).toHaveLength(1);
    const { firstYear } = outcome.result.results[0];
    // ERSE adds its rounded parcels: a cent of difference.
    expect(Math.abs(firstYear.total - total)).toBeLessThanOrEqual(0.01 + 1e-9);
    expect(firstYear.power + firstYear.energy).toBeCloseTo(network + energy, 1);
    // Where the discount is more than the 23% base, ERSE lets that VAT go negative and the engine takes
    // the rest off the 6% base: the same total, another split (electricityTariffComparison.test.ts).
    if (firstYear.vatStandard > 1e-9) expect(firstYear.newClientDiscount).toBeCloseTo(discounts, 1);
  });
});
