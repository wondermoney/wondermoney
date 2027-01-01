import assert from "node:assert/strict";

import { test } from "vitest";

import { buildCurrencyOptions } from "./currency-field";
import { currencyKeywords, withCurrencyNames } from "./currency-names";

const currencies = [
  { currencyKey: 1, code: "CZK", description: "Czech Koruna" },
  { currencyKey: 2, code: "EUR", description: "Euro" },
  { currencyKey: 3, code: "XQZ", description: "House Points" },
];

test.each([
  ["en", "Czech Koruna"],
  ["pt", "Coroa checa"],
  ["es", "Corona checa"],
  ["it", "Corona ceca"],
  ["fr", "Couronne tchèque"],
  ["de", "Tschechische Krone"],
])("names a currency in %s, in the server's order", (locale, name) => {
  const named = withCurrencyNames(currencies, locale);
  assert.equal(named[0]!.description, name);
  assert.deepEqual(named.map((currency) => currency.code), ["CZK", "EUR", "XQZ"]);
});

test("keeps the server's name for a currency the browser has none for", () => {
  assert.equal(withCurrencyNames(currencies, "pt")[2]!.description, "House Points");
});

test("keeps a code that is not a currency's as it came, rather than losing the list", () => {
  const odd = [{ currencyKey: 4, code: "USDT", description: "Tether" }];
  assert.equal(withCurrencyNames(odd, "pt")[0]!.description, "Tether");
});

test("a currency is found without typing its name's accents", () => {
  const franc = { currencyKey: 5, code: "CHF", description: "Swiss Franc" };
  const [named] = withCurrencyNames([franc], "pt");
  assert.deepEqual(currencyKeywords(named!), ["CHF", "Franco suíço", "Swiss Franc", "Franco suico"]);
});

test.each([
  ["Polish złoty", "Polish zloty"],
  ["Vietnamese đồng", "Vietnamese dong"],
])("finds %s as %s", (description, typed) => {
  const currency = { currencyKey: 6, code: "XQZ", description };
  assert.ok(currencyKeywords(currency).includes(typed));
});

test("a currency is found by its code, its name in the reader's language and its English one", () => {
  const [koruna] = buildCurrencyOptions(withCurrencyNames(currencies, "pt"))!;
  assert.equal(koruna!.label, "CZK (Coroa checa)");
  assert.deepEqual(koruna!.keywords, ["CZK", "Coroa checa", "Czech Koruna"]);
});
