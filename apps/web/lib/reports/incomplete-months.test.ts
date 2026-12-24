import assert from "node:assert/strict";

import { test } from "vitest";

import { comparableMonths, incompleteMonths } from "./incomplete-months";

const month = (key: string, isComplete?: boolean) => ({
  date: `${key}-01T00:00:00.000Z`,
  isComplete,
});

test("does not join months across one with nothing known", () => {
  assert.equal(
    incompleteMonths([month("2026-08", false), month("2026-10", false)], "en"),
    "Aug 2026, Oct 2026",
  );
});

test("names the months known only in part, joining neighbours", () => {
  assert.equal(
    incompleteMonths(
      [
        month("2026-07", true),
        month("2026-08", false),
        month("2026-10", true),
        month("2026-11", false),
        month("2026-12", false),
        month("2027-01", false),
      ],
      "en",
    ),
    "Aug 2026, Nov 2026 – Jan 2027",
  );
});

test("compares only with the months after the last one known in part", () => {
  const points = [
    month("2026-08", true),
    month("2026-09", false),
    month("2026-10", true),
    month("2026-11", true),
  ];
  assert.deepEqual(comparableMonths(points), points.slice(2));
  assert.deepEqual(comparableMonths(points.slice(0, 2)), []);
  assert.deepEqual(comparableMonths(points.slice(2)), points.slice(2));
});

test("compares only with the months after one in which nothing is known", () => {
  const points = [month("2026-08", true), month("2026-10", true), month("2026-11", true)];
  assert.deepEqual(comparableMonths(points), points.slice(1));
});

test("says nothing when every month is whole, or an older API does not say", () => {
  assert.equal(incompleteMonths([month("2026-07", true), month("2026-08")], "en"), null);
});
