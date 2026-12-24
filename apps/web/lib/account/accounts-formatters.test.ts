import assert from "node:assert/strict";

import { afterEach, beforeEach, test, vi } from "vitest";

import { formatTxDate } from "./accounts-formatters";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 12), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

for (const [locale, today, yesterday, earlier] of [
  ["en", "Today", "Yesterday", "Feb 3"],
  ["pt", "Hoje", "Ontem", "3 de fev."],
  ["es", "Hoy", "Ayer", "3 feb"],
] as const) {
  test(`a recent transaction's day is in the reader's language: ${locale}`, () => {
    assert.equal(formatTxDate("2026-12-24T00:00:00.000Z", locale), today);
    assert.equal(formatTxDate("2026-12-23T00:00:00.000Z", locale), yesterday);
    assert.equal(formatTxDate("2026-02-03T00:00:00.000Z", locale), earlier);
  });
}
