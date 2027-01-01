// The energy-price formulas of the indexed (OMIE) household offers in ERSE's export
// (data/electricityOffers.ts), each read from the supplier's own documents on the day given. Kept by
// hand: check them when the offers refresh shows a supplier's indexed prices or documents changed,
// and at least every quarter (several suppliers may revise their adders in January, April, July and
// October). The form of each formula is in indexedPricing.ts (IndexedFormula).
//
// Only offers whose supplier publishes every term of the formula are here. The others stay on
// ERSE's estimate (the comparison marks them `estimated`), for the reason given:
// - Plenitude (Power Index, Energy Index, Tendência), Luzboa and Rockwatt (SPOTDEF, Autorock, Indie
//   Spot), Coopérnico (Único), Audax (TOP T0 to T4), Alfa Energia (Power Index BTN) and Nossa
//   Energia: their formulas add the system operator's costs (REN "custos de gestão do sistema",
//   deviations) or guarantees of origin at the actual monthly value, which they do not publish.
// - Iberdrola (Simples Indexado Dinâmico, Tri-Horário Indexado): both fichas are past their own
//   validity date (30 June and 30 September 2026), and the live pages give other loss factors and
//   adders than the fichas.
// - Luzigás (Super LIG Index): the ficha and the tariff page give different K and system-cost
//   values, and the network-access tariff is not mentioned.
// - Oeneo (Flex): its only stated adder (0,00206 EUR/kWh for operating, system and deviation costs
//   and the social-tariff financing together) equals the social-tariff charge alone, and the
//   guarantees of origin have no value.
// - Portulogos (Plano Ajustado GO 30): the product is not on the supplier's site; its indexed ficha
//   publishes the formula without any of its values.
// - Lógica (Base Index S): its ficha for January 2027 (v.5.01, until 31/01/2027, read on 2027-01-01)
//   charges 0,3218 EUR/day at 3,45 kVA plus the network tariff, 0,4836 in all, and ERSE still lists
//   0,3011. The ficha is the contract, so the whole listing is left out of the offers
//   (WITHHELD_LISTINGS in scripts/build-electricity-offers.mjs) until ERSE's price changes; then read
//   the ficha again and add the formula back.
//   https://logicaenergy.pt/wp-content/uploads/2026/12/Ficha-Padronizada_BIS.v.5.01_V1.pdf
// Never copy formulas from third-party simulators: each one here cites the supplier's document.
// The social-tariff financing charge (`levies`, 0,0019218 EUR/kWh) is ERSE's for 2027: 1,9218 EUR/MWh
// in Quadro I (page 5) of its Diretiva n.º 9/2026 (ERSE's own numbering), read on 2027-01-01. Update
// it each January with the new Diretiva.
// https://www.erse.pt/media/fsiovwb5/diretiva-9-2026-numera%C3%A7%C3%A3o-erse.pdf

import type { IndexedFormula } from "../indexedPricing";

const READ_ON = "2027-01-01";

export const INDEXED_FORMULAS_REVIEWED = READ_ON;

export const INDEXED_FORMULAS: readonly IndexedFormula[] = [
  {
    supplier: "EDPC",
    product: "Eletricidade Indexada média",
    // EDP's bundle for 1 January 2027 has eight fichas of this product: electricity only (pages 1 to
    // 24) and with the indexed gas (pages 25 to 52), each with and without direct debit and electronic
    // invoice, all with the same K1, K2, K3 and losses. ERSE's export also lists it with the fixed gas
    // and in the "Pack Funciona" offers, whose January fichas are not in the bundle: ERSE gives them
    // the same power and energy prices, as it did in 2026, when their fichas repeated these terms.
    // The bundle's other electricity K1, 1.07, is "Eletricidade Indexada Horária" (quarter-hourly, not
    // in ERSE's export). indexedPricing.test.ts checks every one of these offers.
    offerName: /Eletricidade Indexada média/,
    basis: "periodMean",
    // "POMIE i: ... preço médio do mercado ibérico ... apurado de acordo com a opção tarifária
    // contratada e para o período de consumo" (ficha, p. 2): a mean of the period's hours, which no
    // consumption weighs.
    weighting: "none",
    losses: { kind: "fixed", factor: 1.1603 },
    multiplier: 1.09,
    beforeLosses: 0,
    adder: 0.0282,
    levies: 0,
    tar: "added",
    options: ["simple", "biHourly", "triHourly"],
    sources: [
      {
        document: "EDP Comercial, Ficha normalizada de oferta de fornecimento de energia, Eletricidade Indexada média (EDPC138, 23122026, em vigor em 01/01/2027)",
        url: "https://www.edp.pt/pdf/fin/fins_index.pdf",
        location: "PDF page 2 (Pag 2/6 of the offer's ficha); pages 8, 14, 20, 26, 33, 40 and 47 repeat it",
        readOn: READ_ON,
        quote:
          "Preço = Σi [(POMIE i × (1 + Perdas i) × K1 + K2 + TAREnergia i) × Consumo i] + (K3 + TARPotência) × Nº de dias. " +
          "POMIE i: Correspondente ao preço médio do mercado ibérico de eletricidade em Portugal (OMIE PT), apurado de acordo com a opção tarifária contratada e para o período de consumo. " +
          "Perdas i = 16.03%. K1 = 1.09. K2 = 0.0282 €/kWh. K3 = 0.1153 €/dia.",
      },
    ],
    caveat:
      "\"Preço médio ... apurado de acordo com a opção tarifária\" is read as the arithmetic mean of OMIE PT over each tariff period's hours of the billing month; the ficha does not say whether it is weighted by consumption. ERSE's January 2027 prices for these offers are 0,0006 EUR/kWh below this formula at the OMIE figure the other suppliers share (they fit losses of 15,63%, not the ficha's 16,03%); the ficha is the contract, so its figure is used.",
  },
  {
    supplier: "GOLD",
    product: "Tarifa Index 04/25",
    offerName: /^Tarifa (Dual )?Index\b.*04\/25/,
    basis: "monthMean",
    // "Pomie = Valor médio do período de faturação" (ficha, p. 5): the month's mean.
    weighting: "none",
    losses: { kind: "monthly", factors: [1.29, 1.18, 1.18, 1.15, 1.11, 1.1, 1.15, 1.13, 1.1, 1.1, 1.16, 1.25] },
    multiplier: 1,
    beforeLosses: 0,
    // QTarifa 0,02425 + CG 0,03.
    adder: 0.05425,
    // Social-tariff financing, ERSE Diretiva n.º 9/2026, for 2027.
    levies: 0.0019218,
    tar: "added",
    options: ["simple"],
    sources: [
      {
        document: "Goldenergy, Ficha normalizada, tarifários indexados (preços para novas adesões atualizados a 01-01-2027)",
        url: "https://goldenergy.pt/resources/data/website/documentos/ficha-normalizada-indexados.pdf",
        location: "p. 5 (Tarifa Index 04/25), repeated on pp. 8 and 9 for the dual offers",
        readOn: READ_ON,
        quote:
          "CE = ((Pomie* (1 + Perdas) + QTarifa + CG ) * Consumo) + (TEPAi * Consumo). Pomie = Valor médio do período de faturação, do mercado diário publicado pelo Operador do Mercado Ibérico de Energia (€/kWh). " +
          "Perdas: jan 29%, fev 18%, mar 18%, abr 15%, mai 11%, jun 10%, jul 15%, ago 13%, set 10%, out 10%, nov 16%, dez 25%. QTarifa = 0,02425 €/kWh. CG = 0,03 €/kWh. " +
          "Ao preço da eletricidade acresce o encargo com o financiamento da tarifa social de eletricidade, fixado pela ERSE na Diretiva n.º 9/2026, no valor de 0,0019218 €/kWh para 2027.",
      },
    ],
    caveat: "The billing period's average is read as OMIE Portugal's arithmetic mean over the month; the ficha names neither the weighting nor the price zone.",
  },
  {
    supplier: "GOLD",
    product: "Tarifa Index 100% Online",
    offerName: /^Tarifa (Dual )?Index\b.*100% Online/,
    basis: "monthMean",
    weighting: "none",
    losses: { kind: "monthly", factors: [1.29, 1.18, 1.18, 1.15, 1.11, 1.1, 1.15, 1.13, 1.1, 1.1, 1.16, 1.25] },
    multiplier: 1,
    beforeLosses: 0,
    // QTarifa 0,02425 + CG 0,005 (0,03 if direct debit or the electronic invoice is cancelled).
    adder: 0.02925,
    levies: 0.0019218,
    tar: "added",
    options: ["simple"],
    sources: [
      {
        document: "Goldenergy, Ficha normalizada, tarifários indexados (preços para novas adesões atualizados a 01-01-2027)",
        url: "https://goldenergy.pt/resources/data/website/documentos/ficha-normalizada-indexados.pdf",
        location: "pp. 11, 13 and 14 (Tarifa Index 100% Online, with direct debit and electronic invoice)",
        readOn: READ_ON,
        quote:
          "CE = ((Pomie* (1 + Perdas) + QTarifa + CG ) * Consumo) + (TEPAi * Consumo). QTarifa = 0,02425 €/kWh. CG = 0,005 €/kWh – Custo de gestão por cada kWh consumido pelo Cliente. " +
          "Perdas as in Tarifa Index 04/25. Acresce o encargo com o financiamento da tarifa social ... 0,0019218 €/kWh para 2027.",
      },
    ],
    caveat: "As Tarifa Index 04/25.",
  },
  {
    supplier: "END",
    product: "Tarifa Indexada",
    offerName: /^Tarifa Indexada Endesa\b/,
    basis: "monthMean",
    // "B – ... Preço médio diário do OMIE em Portugal para o período de faturação" (p. 4).
    weighting: "none",
    losses: { kind: "fixed", factor: 1 },
    multiplier: 1,
    beforeLosses: 0,
    adder: 0,
    levies: 0,
    // "A" holds the access tariffs, estimated system services and losses, and the margin.
    tar: "included",
    periodTerms: [
      { fromKva: 1.15, toKva: 2.3, simple: 0.109409 },
      { fromKva: 3.45, toKva: 6.9, simple: 0.109409, biHourly: [0.127166, 0.072035] },
      { fromKva: 10.35, toKva: 13.8, simple: 0.109409, biHourly: [0.127148, 0.071984], triHourly: [0.294252, 0.073425, 0.071904] },
      { fromKva: 17.25, toKva: 20.7, simple: 0.109354, biHourly: [0.127134, 0.071963], triHourly: [0.294252, 0.073425, 0.071883] },
      { fromKva: 27.6, toKva: 41.4, triHourly: [0.294752, 0.084625, 0.071083] },
    ],
    options: ["simple", "biHourly", "triHourly"],
    sources: [
      {
        document: "Endesa, Ficha contratual padronizada Indexada (F26.0430, documento editado a 25/11/2026)",
        url: "https://www.endesa.pt/content/dam/endesa-pt/precos/tarifa-indexada.pdf",
        location: "p. 2 (price table: A by option, period and power) and p. 4 (formula)",
        readOn: READ_ON,
        quote:
          "Fatura = ( CG + TP ) d + ( A + B ) consumo. A – Outros custos Simples: Preço de tarifas de acesso, custo de serviço de sistemas estimados, perdas estimadas e margem do comercializador. " +
          "B – Custos Energia Indexada: Eletricidade: Preço médio diário do OMIE em Portugal para o período de faturação.",
      },
    ],
    caveat:
      "Page 3 of the same ficha defines B as \"Preço horário do OMIE em Portugal para o período de faturação\"; the arithmetic mean of the month (page 4 and the offer page) is used. This is still the 2026 ficha: A includes the network tariffs of 2026, and ERSE's export of 1 January 2027 lists no Endesa offer. Read the new ficha when Endesa is back in it.",
  },
  {
    supplier: "GALP",
    product: "Plano Flexível",
    offerName: /^Plano Flexível\b/,
    basis: "quarterHour",
    // Billed on the profile, whatever the meter reads: "Q consumida perfilada i – Consumo perfilado
    // resulta da distribuição do consumo total em períodos ... de acordo com (i) perfil de consumo
    // publicado pela ERSE" (offer page, Plano Flexível). Only Plano Dinâmico uses the real diagram.
    weighting: "profile",
    losses: { kind: "profile" },
    multiplier: 1,
    // Ci from the live offer page. Galp's loss value behind ERSE's figure is not published, so this
    // cannot be checked exactly against ERSE: at ERSE's own OMIE figure (0,15201 EUR/kWh), with the
    // E-REDES/REN loss profile, it prices about 0,002 to 0,0045 EUR/kWh above ERSE's implied energy
    // price, which points to a Ci of about 0,017. The ficha's 0,0159 would price about 0,002 below.
    beforeLosses: 0.0191,
    adder: 0,
    levies: 0,
    tar: "added",
    options: ["simple", "biHourly", "triHourly"],
    sources: [
      {
        document: "Galp, Plano Flexível (offer page, \"Como é calculado o preço de energia de eletricidade no Plano Flexível?\")",
        url: "https://www.galp.com/pt/casa/planos-eletricidade-e-gas/eletricidade-indexada",
        location: "FAQ, Plano Flexível",
        readOn: READ_ON,
        quote:
          "Energia = ((∑[ (PMi+Ci) * (1+Li)]*Q consumida perfilada i)/Q total consumida). PMi – preço horário em mercado ibérico OMIE – Portugal (€/kWh) ...; " +
          "Ci – Componente de Comercializador ... é de 0,0191€/kWh ...; Li – aplicação dos valores fixos em percentagem para perdas ..., publicados pela ERSE ...; " +
          "Q consumida perfilada i – Consumo perfilado resulta da distribuição do consumo total ... de acordo com (i) perfil de consumo publicado pela ERSE",
      },
    ],
    caveat:
      "The Plano dinâmico ficha (https://www.galp.com/pt/casa/system/files/2026-09/plano-indexado-residencial-fno.pdf, pp. 3 and 4, a different product with a Plano Flexível clause) gives Ci = 0,0159 EUR/kWh, the live Plano Flexível page 0,0191; Ci may be revised each quarter, and the page's value is used. Li is read as the low-voltage loss profile (data/omiePrices.ts).",
  },
];
