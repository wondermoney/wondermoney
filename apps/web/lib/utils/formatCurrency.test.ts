import assert from "node:assert/strict";

import { test } from "vitest";

import {
  formatCurrencyForLocale,
  formatCurrencyForScreenReader,
} from "./formatCurrency";
import { unitPriceDigits } from "./unitPriceDigits";

/**
 * Always pass a locale: without one `Intl` falls back to whatever locale the
 * runtime happens to have (English on CI), which would pin the runtime rather
 * than the behaviour.
 */
test("money formats in the locale they are given", () => {
  const en = formatCurrencyForLocale(1234.56, "EUR", "en");
  const pt = formatCurrencyForLocale(1234.56, "EUR", "pt");

  assert.notEqual(en, pt, "en and pt must not render a euro amount the same way");

  // en prefixes the symbol and uses a decimal point.
  assert.ok(en.startsWith("€"), `expected en to lead with the symbol, got ${en}`);
  assert.ok(en.includes("1,234.56"), `expected en grouping and decimal, got ${en}`);

  // pt suffixes it and uses a decimal comma. Note it does *not* group at four
  // digits: pt-PT sets minimumGroupingDigits to 2, so `1234,56` is correct and
  // grouping only appears from five digits up — asserted separately below.
  assert.ok(pt.trimEnd().endsWith("€"), `expected pt to end with the symbol, got ${pt}`);
  assert.ok(pt.includes("1234,56"), `expected pt decimal comma, got ${pt}`);
});

test("pt groups thousands once the number is long enough to be grouped", () => {
  const pt = formatCurrencyForLocale(1234567.89, "EUR", "pt");

  assert.ok(pt.includes("567,89"), `expected pt decimal comma, got ${pt}`);
  assert.ok(/1.234.567/.test(pt), `expected pt thousands grouping, got ${pt}`);
});

test("an unknown currency code falls back to a plain decimal rather than throwing", () => {
  assert.doesNotThrow(() =>
    formatCurrencyForLocale(1234.56, "NOTACODE", "en"),
  );
});

const plain = (text: string) => text.replace(/\s/gu, " ");

test("money shows the decimals its currency has", () => {
  const format = (value: number, currency: string) =>
    plain(formatCurrencyForLocale(value, currency, "en"));

  assert.equal(format(1250.4, "JPY"), "¥1,250");
  assert.equal(format(12.345, "KWD"), "KWD 12.345");
  assert.equal(format(12.3, "KWD"), "KWD 12.300");
  assert.equal(format(12.345, "USD"), "$12.35");
});

test("the spoken form has the same decimals", () => {
  const speak = (value: number, currency: string) =>
    plain(formatCurrencyForScreenReader(value, currency, "en"));

  assert.equal(speak(1250, "JPY"), "1,250 Japanese yen");
  assert.equal(speak(12.345, "KWD"), "12.345 Kuwaiti dinars");
  assert.equal(speak(12.5, "EUR"), "12.50 euros");
});

test("whole and compact figures stay as asked", () => {
  const format = (currency: string, options: Intl.NumberFormatOptions) =>
    plain(formatCurrencyForLocale(12345.678, currency, "en", options));

  assert.equal(format("KWD", { maximumFractionDigits: 0 }), "KWD 12,346");
  assert.equal(
    format("KWD", { maximumFractionDigits: 1, notation: "compact" }),
    "KWD 12.3K",
  );
  assert.equal(
    format("JPY", { maximumFractionDigits: 1, notation: "compact" }),
    "¥12.3K",
  );
});

test("a unit price keeps decimals its currency does not have", () => {
  const price = (value: number, currency: string) =>
    plain(
      formatCurrencyForLocale(
        value,
        currency,
        "en",
        unitPriceDigits(value, currency),
      ),
    );

  assert.equal(price(3250.5, "JPY"), "¥3,250.5");
  assert.equal(price(3250, "JPY"), "¥3,250");
  assert.equal(price(1.234, "KWD"), "KWD 1.234");
  assert.equal(price(12.5, "EUR"), "€12.50");
  assert.equal(price(0.000012, "JPY"), "¥0.000012");
});

test("decimals follow ISO 4217, not what the runtime's Intl shows", () => {
  const format = (value: number, currency: string, options?: Intl.NumberFormatOptions) =>
    plain(formatCurrencyForLocale(value, currency, "en", options));

  assert.equal(format(1250.5, "HUF"), "HUF 1,250.50");
  assert.equal(format(1250, "COP"), "COP 1,250.00");
  assert.equal(format(1.2345, "IQD"), "IQD 1.235");
  assert.equal(format(1250.5, "HUF", { maximumFractionDigits: 0 }), "HUF 1,251");
  assert.equal(format(12000, "HUF", { maximumFractionDigits: 1, notation: "compact" }), "HUF 12K");
  assert.match(
    formatCurrencyForScreenReader(1250.5, "HUF", "en"),
    /1,250\.50/,
  );
});
