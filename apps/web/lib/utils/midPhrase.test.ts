import assert from "node:assert/strict";

import { test } from "vitest";

import { midPhrase } from "./midPhrase";

test("a label inside a phrase is in lower case", () => {
  assert.equal(midPhrase("Year to Date", "en"), "year to date");
  assert.equal(midPhrase("Depuis le 1er janvier", "fr"), "depuis le 1er janvier");
});

test("German nouns keep their capital", () => {
  assert.equal(midPhrase("Seit Jahresbeginn", "de"), "seit Jahresbeginn");
  assert.equal(midPhrase("1 Monat", "de"), "1 Monat");
  assert.equal(midPhrase("Alle zwei Wochen", "de"), "alle zwei Wochen");
});
