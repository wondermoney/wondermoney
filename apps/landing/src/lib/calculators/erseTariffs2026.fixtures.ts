// The regulated prices, network tariffs and social-tariff discount of 1 October to 31 December 2026,
// kept for the tests that check the engine against ERSE's simulator as it answered on 2026-11-20
// (electricityTariffComparison.fixtures.ts). Not used by any page: data/erseTariffs.ts has today's.
// - ERSE, Diretiva n.º 4/2026, artigo 31.º (regulated prices from 1 October 2026):
//   https://www.erse.pt/media/hjab13zj/diretiva-erse-4-2026-ajuste-tenergia-se-4t2026.pdf
// - ERSE, Diretiva n.º 1/2026, artigos 15.º and 41.º (network tariffs and social discount of 2026):
//   https://files.diariodarepublica.pt/2s/2026/01/004000000/0018600288.pdf

import type { ERSE_TARIFFS } from "./data/erseTariffs";

export function erseTariffsOf2026(current: typeof ERSE_TARIFFS) {
  return {
    ...current,
    version: 2,
    effectiveFrom: "2026-10-01",
    checkedOn: "2026-11-20",
    powerPerDay: { 3.45: 0.1917, 4.6: 0.2499, 5.75: 0.3079, 6.9: 0.3659 },
    energyPerKwh: { simple: 0.1711, biPeak: 0.2045, biOffPeak: 0.1143 },
    tarPowerPerDay: { 1.15: 0.0573, 2.3: 0.1145, 3.45: 0.1718 },
    tarEnergyPerKwh: {
      upTo20_7: { simple: 0.0607, offValley: 0.0835, valley: 0.0158, peak: 0.2452, shoulder: 0.0412, triValley: 0.0158 },
      above20_7: { peak: 0.2457, shoulder: 0.0524, triValley: 0.015 },
    },
    socialTariff: {
      ...current.socialTariff,
      powerPerDay: { 1.15: 0.0361, 2.3: 0.0722, 3.45: 0.1083, 4.6: 0.1444, 5.75: 0.1806, 6.9: 0.2166 },
      energyPerKwh: 0.0468,
    },
  };
}
