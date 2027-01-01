import { describe, expect, it } from "vitest";
import { computeCryptoTax, cryptoIncomeYear, CRYPTO_TAX_EXAMPLE, type CryptoSale, type CryptoTaxInput } from "./cryptoTax";

const sale = (patch: Partial<CryptoSale> = {}): CryptoSale => ({
  kind: "cash", acquired: "2026-01-01", disposed: "2026-12-31",
  acquisition: 1_000, proceeds: 1_500, purchaseFees: 10, saleFees: 5, ...patch,
});
const input = (sales: CryptoSale[], patch: Partial<CryptoTaxInput> = {}): CryptoTaxInput => ({
  ...CRYPTO_TAX_EXAMPLE, sales, ...patch,
});
const result = (value: CryptoTaxInput) => {
  const calculation = computeCryptoTax(value);
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
};

describe("Portuguese crypto cash-sale tax for 2026", () => {
  it("includes a 364-day gain and excludes gains AND losses from exactly 365 days", () => {
    expect(result(input([sale()])).sales[0]).toMatchObject({ days: 364, excluded: false, gain: 485 });
    for (const proceeds of [1_500, 500]) {
      const value = result(input([sale({ acquired: "2025-12-31", proceeds })]));
      expect(value.sales[0]).toMatchObject({ days: 365, excluded: true });
      expect(value.balance).toBe(0);
      expect(value.tax).toBe(0);
    }
  });

  it("deducts necessary purchase and sale fees once, and taxes the annual net balance", () => {
    const value = result(input([sale(), sale({ proceeds: 800, purchaseFees: 0, saleFees: 0 })]));
    expect(value.balance).toBe(285);
    expect(value.fees).toBe(15);
    expect(value.tax).toBe(79.8);
  });

  it("does not use a long-held loss to offset a short-held gain", () => {
    const value = result(input([sale(), sale({ acquired: "2025-01-01", proceeds: 0 })]));
    expect(value.balance).toBe(485);
    expect(value.excludedLosses).toBe(1_015);
    expect(value.tax).toBe(135.8);
  });

  it("returns a loss without a negative tax or a promised carry-forward", () => {
    expect(result(input([sale({ proceeds: 500 })]))).toMatchObject({ balance: -515, taxable: 0, tax: 0 });
  });

  it("preserves cents and rounds the 28% only after adding the annual balance", () => {
    const value = result(input([sale({ acquisition: 0.1, proceeds: 0.3, purchaseFees: 0.01, saleFees: 0.02 })]));
    expect(value.balance).toBe(0.17);
    expect(value.tax).toBe(0.05);
  });

  it("counts calendar days across leap years and includes purchases before 2023", () => {
    expect(result(input([sale({ acquired: "2024-02-29", disposed: "2026-02-28" })])).sales[0].days).toBe(730);
    expect(result(input([sale({ acquired: "2020-01-01" })])).sales[0].excluded).toBe(true);
  });

  it("works the published three-sale example", () => {
    expect(result(CRYPTO_TAX_EXAMPLE)).toMatchObject({ balance: 1_150, taxable: 1_150, excludedGains: 2_000, excludedLosses: 0, tax: 322, fees: 50 });
  });

  it.each(["swap", "payment", "nft", "security", "reward", "business", "gift", "transfer", "exit"] as const)("refuses unsupported %s disposals instead of reporting zero tax", (kind) => {
    expect(computeCryptoTax(input([sale(), sale({ kind })]))).toEqual({ ok: false, errors: { "1.kind": "unsupported" } });
  });

  it.each(["resident", "eligibleJurisdictions", "fifoConfirmed"] as const)("requires %s before estimating", (field) => {
    expect(computeCryptoTax(input([sale()], { [field]: false }))).toEqual({ ok: false, errors: { [field]: "scope" } });
  });

  it("rejects other tax years and sales outside the selected year", () => {
    expect(computeCryptoTax(input([sale()], { year: 2025 })).ok).toBe(false);
    expect(computeCryptoTax(input([sale({ disposed: "2027-01-01" })]))).toEqual({ ok: false, errors: { "0.disposed": "year" } });
    expect(computeCryptoTax(input([sale({ disposed: "2028-01-01" })], { year: 2028 })).ok).toBe(false);
  });

  it("splits 31 December 2026 and 1 January 2027 into two income years with the same rules", () => {
    const last = sale({ acquired: "2026-06-01", disposed: "2026-12-31" });
    const first = sale({ acquired: "2026-06-01", disposed: "2027-01-01" });
    expect(cryptoIncomeYear([last])).toBe(2026);
    expect(cryptoIncomeYear([first])).toBe(2027);
    expect(result(input([last], { year: 2026 })).tax).toBe(135.8);
    expect(result(input([first], { year: 2027 })).tax).toBe(135.8);
    expect(computeCryptoTax(input([first, last], { year: 2027 }))).toEqual({ ok: false, errors: { "1.disposed": "year" } });
    // 2027 still excludes a lot held for 365 days.
    expect(result(input([sale({ acquired: "2026-01-01", disposed: "2027-01-01" })], { year: 2027 })).sales[0]).toMatchObject({ days: 365, excluded: true });
  });

  it("falls back to the first supported year when the first sale has no usable date", () => {
    expect([cryptoIncomeYear([]), cryptoIncomeYear([sale({ disposed: "" })]), cryptoIncomeYear([sale({ disposed: "2025-05-01" })])]).toEqual([2026, 2026, 2026]);
  });

  it.each([
    { acquired: "2026-02-30" }, { acquired: "" }, { disposed: "" },
    { acquired: "2026-12-31", disposed: "2026-01-01" },
    { acquisition: NaN }, { proceeds: Infinity }, { purchaseFees: -1 }, { saleFees: 100_000_001 },
  ])("rejects invalid or incomplete inputs: %j", (patch) => {
    expect(computeCryptoTax(input([sale(patch)])).ok).toBe(false);
  });

  it("requires at least one sale", () => {
    expect(computeCryptoTax(input([]))).toEqual({ ok: false, errors: { sales: "empty" } });
  });
});
