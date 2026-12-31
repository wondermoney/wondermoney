import { describe, expect, it } from "vitest";

import { niceTicks, tickDecimals } from "./chart-axis";
import { formatCompactCurrency } from "./chart-formatters";

const LOCALES = ["en", "pt-PT", "es", "fr", "it", "de"];
const label = (value: number, locale = "en", currency?: string) =>
  formatCompactCurrency(value, locale, currency).replace(
    /[\u00a0\u202f]/g,
    " ",
  );

describe("the labels of a money axis", () => {
  it("keeps evenly spaced lines apart, across a thousand and across a million", () => {
    expect(
      [0, 350, 700, 1050, 1400].map((tick) => label(tick, "en", "EUR")),
    ).toEqual(["€0", "€350", "€700", "€1.05K", "€1.4K"]);
    expect(label(1_250_000, "en", "EUR")).toBe("€1.25M");
    expect(label(1_250_000, "de", "EUR")).toBe("1,25 Mio. €");
  });

  it("writes a line in full when its short form would round it", () => {
    // A mortgage's balance, never near zero.
    expect(
      [-1_250_400, -1_250_000, -1_249_600].map((tick) =>
        label(tick, "en", "EUR"),
      ),
    ).toEqual(["-€1,250,400", "-€1.25M", "-€1,249,600"]);
    expect([0, 0.005, 0.01].map((tick) => label(tick, "en", "EUR"))).toEqual([
      "€0",
      "€0.005",
      "€0.01",
    ]);
  });

  it.each([
    ["de", "2.920 €"],
    ["es", "2,92 mil €"],
    ["fr", "2,92 k €"],
    ["pt-PT", "2,92 mil €"],
  ])("groups four digits the way amounts do in %s", (locale, expected) => {
    expect(label(2920, locale, "EUR")).toBe(expected);
  });

  it.each([
    ["de", ["7.000 €", "14.000 €", "21.000 €", "28.000 €"]],
    ["es", ["7 mil €", "14 mil €", "21 mil €", "28 mil €"]],
    ["pt-PT", ["7 mil €", "14 mil €", "21 mil €", "28 mil €"]],
    ["it", ["7K €", "14K €", "21K €", "28K €"]],
  ])("writes the lines on both sides of 10,000 alike in %s", (locale, expected) => {
    expect(
      [7000, 14_000, 21_000, 28_000].map((tick) => label(tick, locale, "EUR")),
    ).toEqual(expected);
  });

  it("reads zero as zero and ignores what floating point adds to a tick", () => {
    expect(label(-0, "en", "EUR")).toBe("€0");
    expect(label(0.1 + 0.2, "en", "EUR")).toBe("€0.3");
  });

  it("shows a plain number when the currency is not known", () => {
    expect(label(1050)).toBe("1.05K");
  });

  it.each(LOCALES)("never repeats a label in %s", (locale) => {
    for (const currency of ["JPY", "EUR", "KWD"]) {
      for (let size = 0.02; size < 1e12; size *= 3.7) {
        for (const [low, high] of [
          [0, size],
          [-size / 3, size],
          [-size, -size * 0.999],
        ]) {
          const labels = niceTicks(low!, high!).map((tick) =>
            label(tick, locale, currency),
          );
          expect(new Set(labels).size).toBe(labels.length);
        }
      }
    }
  });
});

describe("tickDecimals", () => {
  it("counts what tells the closest lines apart", () => {
    expect(tickDecimals([250, 300])).toBe(0);
    expect(tickDecimals([1.08, 1.0825, 1.085])).toBe(4);
    expect(tickDecimals([0, 0.000005])).toBe(6);
    expect(tickDecimals([])).toBe(0);
  });
});
