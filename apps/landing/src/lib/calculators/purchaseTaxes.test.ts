import { describe, expect, it } from "vitest";
import {
  HOME_PURCHASE_COSTS,
  HOME_PURCHASE_EXAMPLE,
  HOME_PURCHASE_LIMITS,
  PURCHASE_TAXES_EXAMPLE,
  PURCHASE_TAXES_LIMITS,
  computeHomePurchaseCash,
  computePurchaseTaxes,
  YOUNG_LIMITS,
  imtBands,
  type HomePurchaseInput,
  type PurchaseTaxesInput,
} from "./purchaseTaxes";

function resultFor(overrides: Partial<PurchaseTaxesInput> = {}) {
  const calculation = computePurchaseTaxes({ ...PURCHASE_TAXES_EXAMPLE, year: 2026, ...overrides });
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
}

describe("purchase taxes (IMT and Imposto do Selo, 2026 table)", () => {
  it("derives the published parcela a abater", () => {
    const bands = imtBands("ownPermanent", "mainland", 2026);
    expect(bands[3].deductCents).toBe(1_045_796);
    expect(bands[1].deductCents).toBe(212_692);
    expect(imtBands("secondary", "mainland", 2026)[1].deductCents).toBe(106_346);
  });

  it("matches the parcela a abater of every table in Ofício Circulado 40129/2026", () => {
    const deducts = (use: "ownPermanent" | "secondary", region: "mainland" | "islands") =>
      imtBands(use, region, 2026).map((band) => band.deductCents / 100);
    expect(deducts("ownPermanent", "mainland").slice(0, 5)).toEqual([0, 2_126.92, 6_491.02, 10_457.96, 13_763.35]);
    expect(deducts("secondary", "mainland").slice(0, 5)).toEqual([0, 1_063.46, 5_427.56, 9_394.5, 12_699.89]);
    expect(deducts("ownPermanent", "islands").slice(0, 5)).toEqual([0, 2_658.66, 8_113.8, 13_072.48, 17_204.22]);
    expect(deducts("secondary", "islands").slice(0, 5)).toEqual([0, 1_329.33, 6_784.47, 11_743.15, 15_874.89]);
  });

  it("uses the published regional limits and the regional young tables", () => {
    expect(imtBands("ownPermanent", "islands", 2026).map((band) => band.upTo)).toEqual([
      132_933, 181_838, 247_934, 413_174, 826_228, 1_438_566, Infinity,
    ]);
    expect(imtBands("secondary", "islands", 2026)[4].upTo).toBe(792_414);
    expect(YOUNG_LIMITS("islands", 2026)).toEqual({ full: 413_174, partial: 826_228 });
    // Table IV: 8% of the value minus 17,204.22 above 413,174.
    expect(resultFor({ region: "islands", price: 500_000, loan: 0 }).imt).toBe(22_795.78);
    // Table VI: 7% minus 11,743.15 at 400,000.
    expect(resultFor({ region: "islands", use: "secondary", price: 400_000, loan: 0 }).imt).toBe(16_256.85);
  });

  it("taxes an own permanent home progressively, and stamp duty on the price and the loan", () => {
    expect(resultFor({ price: 200_000, loan: 0 })).toMatchObject({
      imt: 3_542.04, stampPurchase: 1_600, stampLoan: 0, total: 5_142.04,
    });
    expect(resultFor()).toMatchObject({
      imt: 7_042.04, stampPurchase: 2_000, stampLoan: 1_200, total: 10_242.04,
    });
  });

  it("is exempt below the first limit, deducts 13,763.35 from 8% above 330,539 and taxes 6% flat above 660,982", () => {
    expect(resultFor({ price: 106_346, loan: 0 }).imt).toBe(0);
    expect(resultFor({ price: 330_539, loan: 0 }).imt).toBe(12_679.77);
    expect(resultFor({ price: 400_000, loan: 0 }).imt).toBe(18_236.65);
    expect(resultFor({ price: 660_982, loan: 0 }).imt).toBe(39_115.21);
    expect(resultFor({ price: 1_000_000, loan: 0 }).imt).toBe(60_000);
    expect(resultFor({ price: 2_000_000, loan: 0 }).imt).toBe(150_000);
  });

  it("charges secondary homes from the first euro and rustic and other urban flat rates", () => {
    expect(resultFor({ use: "secondary", price: 100_000, loan: 0 }).imt).toBe(1_000);
    expect(resultFor({ use: "secondary", price: 200_000, loan: 0 }).imt).toBe(4_605.5);
    expect(resultFor({ use: "rustic", price: 50_000, loan: 0 }).imt).toBe(2_500);
    expect(resultFor({ use: "otherUrban", price: 50_000, loan: 0 }).imt).toBe(3_250);
  });

  it("uses limits 25% higher in the islands", () => {
    expect(resultFor({ region: "islands", price: 132_933, loan: 0 }).imt).toBe(0);
    expect(resultFor({ region: "islands", price: 200_000, loan: 0 }).imt)
      .toBeLessThan(resultFor({ price: 200_000, loan: 0 }).imt);
  });

  it("taxes the higher of price and tax value", () => {
    expect(resultFor({ price: 150_000, taxValue: 200_000, loan: 0 }))
      .toMatchObject({ reference: 200_000, imt: 3_542.04, stampPurchase: 1_600 });
  });

  it("applies the young-buyer exemption only on request and only for an own permanent home", () => {
    expect(resultFor({ young: true, loan: 0 })).toMatchObject({
      exemption: "full", imt: 0, stampPurchase: 0, youngSaving: 7_042.04 + 2_000,
    });
    expect(resultFor({ young: true })).toMatchObject({ stampLoan: 1_200, total: 1_200 });
    expect(resultFor({ young: false, loan: 0 }).exemption).toBe("none");
    expect(resultFor({ young: true, use: "secondary", loan: 0 }).exemption).toBe("none");
    expect(resultFor({ young: true, price: 400_000, loan: 0 })).toMatchObject({
      exemption: "partial", imt: 5_556.88, stampPurchase: 555.69,
    });
    expect(resultFor({ young: true, price: 700_000, loan: 0 }).exemption).toBe("none");
    expect(resultFor({ young: true, price: 600_000, region: "islands", loan: 100_000 })).toMatchObject({
      exemption: "partial", imt: 14_946.08, stampPurchase: 1_494.61, stampLoan: 600,
    });
    expect(resultFor({ young: true, region: "islands", price: 400_000, loan: 0 }).exemption).toBe("full");
  });

  it("handles zero and rejects blank, negative, oversized and inconsistent amounts", () => {
    expect(resultFor({ price: 0, loan: 0 })).toMatchObject({ total: 0, effectiveRate: 0 });
    expect(computePurchaseTaxes({
      ...PURCHASE_TAXES_EXAMPLE,
      price: NaN,
      taxValue: -1,
      loan: PURCHASE_TAXES_LIMITS.loan + 1,
    })).toEqual({ ok: false, errors: { price: "required", taxValue: "negative", loan: "tooLarge" } });
    expect(computePurchaseTaxes({ ...PURCHASE_TAXES_EXAMPLE, loan: 300_000 }))
      .toEqual({ ok: false, errors: { loan: "loan" } });
  });
});

describe("purchase taxes for deeds signed from 1 January 2027 (Lei n.º 71-D/2026, art. 110.º)", () => {
  const in2027 = (overrides: Partial<PurchaseTaxesInput> = {}) => resultFor({ year: 2027, loan: 0, ...overrides });

  it("uses the limits the law prints for each table", () => {
    const limits = [108_792, 148_816, 202_909, 338_141, 676_185, 1_177_323, Infinity];
    expect(imtBands("ownPermanent", "mainland", 2027).map((band) => band.upTo)).toEqual(limits);
    expect(imtBands("secondary", "mainland", 2027).map((band) => band.upTo)).toEqual(limits);
    expect(YOUNG_LIMITS("mainland", 2027)).toEqual({ full: 338_141, partial: 676_185 });
  });

  it("gives the average rates of CIMT art. 17.º, which the law leaves as they were, at every limit", () => {
    const average = (use: "ownPermanent" | "secondary", price: number) =>
      Math.round((in2027({ use, price }).imt / price) * 1_000_000) / 10_000;
    expect([148_816, 202_909, 338_141].map((price) => average("ownPermanent", price))).toEqual([0.5379, 1.7274, 3.8361]);
    expect([148_816, 202_909, 338_141].map((price) => average("secondary", price))).toEqual([1.2689, 2.2636, 4.1578]);
  });

  it("multiplies the mainland limits by 1.25 in the Azores and Madeira (Lei n.º 21/90), as the 2026 tables do", () => {
    for (const year of [2026, 2027] as const) {
      for (const use of ["ownPermanent", "secondary"] as const) {
        expect(imtBands(use, "islands", year).map((band) => band.upTo))
          .toEqual(imtBands(use, "mainland", year).map((band) => Math.round(band.upTo * 1.25)));
      }
      const mainland = YOUNG_LIMITS("mainland", year);
      expect(YOUNG_LIMITS("islands", year))
        .toEqual({ full: Math.round(mainland.full * 1.25), partial: Math.round(mainland.partial * 1.25) });
    }
  });

  it("charges the new bands, and 2026's for a deed signed in 2026", () => {
    expect(in2027({ price: 108_792 }).imt).toBe(0);
    expect(in2027({ price: 250_000 }).imt).toBe(6_801.5);
    expect(resultFor({ year: 2026, price: 250_000, loan: 0 }).imt).toBe(7_042.04);
    expect(in2027({ price: 1_177_323 }).imt).toBe(70_639.38);
    expect(in2027({ price: 1_177_324 }).imt).toBe(88_299.3);
    // The law gives other homes the same fifth limit as an own home: 8% still applies here.
    expect(in2027({ use: "secondary", price: 650_000 }).imt).toBe(39_008.01);
    expect(resultFor({ year: 2026, use: "secondary", price: 650_000, loan: 0 }).imt).toBe(39_000);
  });

  it("raises the young buyer's limits", () => {
    expect(in2027({ young: true, price: 338_141 })).toMatchObject({ exemption: "full", total: 0 });
    expect(resultFor({ year: 2026, young: true, price: 338_141, loan: 0 }).exemption).toBe("partial");
    expect(in2027({ young: true, price: 400_000 })).toMatchObject({
      exemption: "partial", imt: 4_948.72, stampPurchase: 494.87,
    });
    expect(in2027({ young: true, price: 676_186 }).exemption).toBe("none");
  });
});

function cashFor(overrides: Partial<HomePurchaseInput> = {}) {
  const calculation = computeHomePurchaseCash({ ...HOME_PURCHASE_EXAMPLE, year: 2026, ...overrides });
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
}

describe("cash needed at closing", () => {
  it("itemises the deed-day bill of the financed purchase and of a cash purchase", () => {
    expect(cashFor()).toMatchObject({
      downPayment: 50_000,
      loan: 200_000,
      imt: 7_042.04,
      stampPurchase: 2_000,
      stampLoan: 1_200,
      registration: 250,
      mortgageRegistration: 250,
      dossier: 290,
      appraisalFee: 230,
      otherCharges: 195,
      // 4 % of the 715 of commissions.
      stampOnCommissions: 28.6,
      bankCharges: 743.6,
      // 10,242.04 of taxes + 500 of registration + 743.60 of bank charges.
      beyondFinanced: 11_485.64,
      // The 50,000 down payment plus everything beyond it.
      totalFinanced: 61_485.64,
      imtCash: 7_042.04,
      stampPurchaseCash: 2_000,
      // A cash purchase pays no mortgage stamp duty, no bank charges and no mortgage registration.
      beyondCash: 9_292.04,
      totalCash: 259_292.04,
      ltv: 80,
    });
  });

  it("itemises the same purchase with a deed signed in 2027, the page's worked example", () => {
    expect(HOME_PURCHASE_EXAMPLE.year).toBe(2027);
    expect(cashFor({ year: 2027 })).toMatchObject({
      imt: 6_801.5, beyondFinanced: 11_245.1, totalFinanced: 61_245.1, beyondCash: 9_051.5, totalCash: 259_051.5,
    });
  });

  it("adds up every line of each total exactly", () => {
    const result = cashFor({ price: 312_345.67, downPayment: 62_345.67, valuation: 300_000 });
    const cents = (value: number) => Math.round(value * 100);
    const taxes = cents(result.imt) + cents(result.stampPurchase) + cents(result.stampLoan);
    expect(cents(result.taxesTotal)).toBe(taxes);
    expect(cents(result.beyondFinanced)).toBe(
      taxes + cents(result.registration) + cents(result.mortgageRegistration) + cents(result.bankCharges),
    );
    expect(cents(result.totalFinanced)).toBe(cents(result.downPayment) + cents(result.beyondFinanced));
    expect(cents(result.bankCharges)).toBe(
      cents(result.dossier) + cents(result.appraisalFee) + cents(result.otherCharges) + cents(result.stampOnCommissions),
    );
    expect(cents(result.totalCash)).toBe(cents(312_345.67) + cents(result.beyondCash));
    expect(cents(result.beyondCash)).toBe(
      cents(result.imtCash) + cents(result.stampPurchaseCash) + cents(result.registration),
    );
  });

  it("publishes the registration emoluments and the bank charge defaults it ships", () => {
    expect(HOME_PURCHASE_COSTS.registration).toEqual({ purchase: 250, mortgage: 250 });
    expect(HOME_PURCHASE_COSTS.stampOnCommissionsBp).toBe(400);
    expect(HOME_PURCHASE_COSTS.bankCharges).toEqual({ dossier: 290, appraisal: 230, other: 195 });
    expect(HOME_PURCHASE_EXAMPLE).toMatchObject({
      registration: 250,
      mortgageRegistration: 250,
      dossier: 290,
      appraisalFee: 230,
      otherCharges: 195,
    });
  });

  it("charges no bank commission and no mortgage registration on a full cash purchase", () => {
    const result = cashFor({ downPayment: 250_000 });
    // Every commission line reads zero, not just their total, so the rows of the bill add up.
    expect(result).toMatchObject({
      loan: 0,
      stampLoan: 0,
      mortgageRegistration: 0,
      dossier: 0,
      appraisalFee: 0,
      otherCharges: 0,
      stampOnCommissions: 0,
      bankCharges: 0,
      ltv: 0,
    });
    expect(result.totalFinanced).toBe(result.totalCash);
    expect(result.beyondFinanced).toBe(result.beyondCash);
  });

  it("takes the mortgage stamp duty from the down payment and measures the ratio on the appraisal", () => {
    // Ten per cent down: 1,350 of mortgage stamp duty at 0.6 % of the 225,000 borrowed, and the
    // loan is 90 % of the 250,000 appraisal.
    expect(cashFor({ downPayment: 25_000 })).toMatchObject({ loan: 225_000, stampLoan: 1_350, ltv: 90 });
    // With nothing down the same flat is borrowed in full: the ratio is reported as 100 %, and the
    // calculator applies no cap of its own to it.
    expect(cashFor({ downPayment: 0 })).toMatchObject({ loan: 250_000, stampLoan: 1_500, ltv: 100 });
    // An appraisal of 225,000 is the lower value, so the same loan is 100 % of it.
    expect(cashFor({ downPayment: 25_000, valuation: 225_000 })).toMatchObject({ ltv: 100 });
    // Whatever the down payment, a cash purchase of the same flat costs the same.
    expect(cashFor({ downPayment: 0 }).totalCash).toBe(cashFor({ downPayment: 120_000 }).totalCash);
  });

  it("taxes the higher of price and tax value through both totals", () => {
    // A 250,000 price with a 300,000 VPT: the base is the VPT, the price is what you pay.
    const result = cashFor({ price: 250_000, taxValue: 300_000, downPayment: 50_000 });
    expect(result).toMatchObject({
      reference: 300_000,
      imt: 10_542.04,
      stampPurchase: 2_400,
      stampLoan: 1_200,
      // 14,142.04 of taxes, 500 of registration and 743.60 of bank charges.
      beyondFinanced: 15_385.64,
      totalFinanced: 65_385.64,
      // 12,942.04 of taxes on the cash purchase plus the deed's 250.
      beyondCash: 13_192.04,
      totalCash: 263_192.04,
    });
  });

  it("switches bands at the published limits", () => {
    // The top of the 0 % band pays nothing, one euro more starts the 2 % band.
    expect(cashFor({ price: 106_346, downPayment: 6_346 })).toMatchObject({ imt: 0 });
    expect(cashFor({ price: 106_347, downPayment: 6_347 })).toMatchObject({ imt: 0.02 });
    // At the young full-exemption limit the exemption is total; one euro more makes it partial.
    expect(cashFor({ price: 330_539, young: true, downPayment: 80_539 })).toMatchObject({
      exemption: "full",
      imt: 0,
      stampPurchase: 0,
    });
    expect(cashFor({ price: 330_540, young: true, downPayment: 80_540 })).toMatchObject({
      exemption: "partial",
      imt: 0.08,
      stampPurchase: 0.01,
    });
    expect(cashFor({ price: 330_539, downPayment: 80_539 })).toMatchObject({ imt: 12_679.77 });
  });

  it("keeps every tax bracket, region and the young exemption working through the cash total", () => {
    expect(cashFor({ price: 400_000, downPayment: 80_000, valuation: 400_000 })).toMatchObject({
      imt: 18_236.65,
      stampPurchase: 3_200,
      stampLoan: 1_920,
    });
    // Table IV: 7 % of the 400,000 minus the 13,072.48 of its band.
    expect(cashFor({ price: 400_000, region: "islands", downPayment: 80_000 }).imt).toBe(14_927.52);
    expect(cashFor({ use: "secondary", price: 200_000, downPayment: 40_000 }).imt).toBe(4_605.5);
    const young = cashFor({ young: true, price: 400_000, downPayment: 80_000, valuation: 400_000 });
    expect(young).toMatchObject({ exemption: "partial", imt: 5_556.88, stampPurchase: 555.69 });
    // The exemption leaves the mortgage stamp duty, the registration and the bank charges to pay.
    expect(Math.round(young.totalFinanced * 100)).toBe(8_000_000 + 555_69 + 555_688 + 192_000 + 50_000 + 74_360);
    expect(cashFor({ young: true, downPayment: 0, valuation: 250_000 }).imtCash).toBe(0);
  });

  it("uses the lower of price and appraisal for the loan-to-value, and flags an appraisal below the price", () => {
    expect(cashFor({ valuation: 300_000 })).toMatchObject({ ltv: 80, appraisalBelowPrice: false });
    // A 200,000 appraisal of a 250,000 price: the same 200,000 loan is worth 100 % of it.
    expect(cashFor({ valuation: 200_000 })).toMatchObject({ ltv: 100, appraisalBelowPrice: true });
    // No appraisal entered: the price stands in for it.
    expect(cashFor({ valuation: 0 })).toMatchObject({ ltv: 80, appraisalBelowPrice: false });
  });

  it("reports the taxes as a share of the taxable value", () => {
    expect(cashFor().taxRate).toBeCloseTo((10_242.04 / 250_000) * 100, 10);
    expect(cashFor({ taxValue: 300_000 }).taxRate).toBeCloseTo((cashFor({ taxValue: 300_000 }).imt
      + cashFor({ taxValue: 300_000 }).stampPurchase + 1_200) / 300_000 * 100, 10);
    expect(cashFor({ price: 0, downPayment: 0 }).taxRate).toBe(0);
  });

  it("handles zero totals and rejects blank, negative, oversized and impossible amounts", () => {
    expect(cashFor({ price: 0, taxValue: 0, downPayment: 0, valuation: 0, registration: 0,
      mortgageRegistration: 0, dossier: 0, appraisalFee: 0, otherCharges: 0 })).toMatchObject({
      totalFinanced: 0,
      totalCash: 0,
      beyondFinanced: 0,
      beyondCash: 0,
      ltv: 0,
    });
    expect(computeHomePurchaseCash({
      ...HOME_PURCHASE_EXAMPLE,
      price: NaN,
      downPayment: -1,
      registration: HOME_PURCHASE_LIMITS.registration + 1,
    })).toEqual({
      ok: false,
      errors: { price: "required", downPayment: "negative", registration: "tooLarge" },
    });
    expect(computeHomePurchaseCash({ ...HOME_PURCHASE_EXAMPLE, downPayment: 300_000 }))
      .toEqual({ ok: false, errors: { downPayment: "downPayment" } });
  });
});
