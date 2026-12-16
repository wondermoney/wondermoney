import assert from "node:assert/strict";

import { test } from "vitest";

import {
  budgetPeriodLabel as label,
  budgetYearToDateMonth,
  budgetYearViewMonth,
} from "./period";

// Intl puts thin and narrow spaces around the dash; compare the words.
const budgetPeriodLabel = (...args: Parameters<typeof label>) =>
  label(...args)?.replace(/\s/gu, " ") ?? null;

test("a budget month that starts on the 25th is labelled with its days", () => {
  assert.equal(
    budgetPeriodLabel(
      { firstDay: "2026-10-25", lastDay: "2026-11-24" },
      25,
      "en",
    ),
    "Oct 25 – Nov 24",
  );
  assert.equal(
    budgetPeriodLabel(
      { firstDay: "2026-10-25", lastDay: "2026-11-24" },
      25,
      "pt",
    ),
    "25 de out. – 24 de nov.",
  );
});

test("a budget month across the new year names both years", () => {
  assert.equal(
    budgetPeriodLabel(
      { firstDay: "2026-12-25", lastDay: "2027-01-24" },
      25,
      "es",
    ),
    "25 dic 2026 – 24 ene 2027",
  );
});

test("a calendar month needs no label: start day 1 or no start day", () => {
  const november = { firstDay: "2026-11-01", lastDay: "2026-11-30" };
  assert.equal(budgetPeriodLabel(november, 1, "en"), null);
  assert.equal(budgetPeriodLabel(november, undefined, "en"), null);
  assert.equal(budgetPeriodLabel(undefined, 25, "en"), null);
});

test("the days are read as calendar days, whatever the viewer's zone", () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    assert.equal(
      budgetPeriodLabel(
        { firstDay: "2026-01-28", lastDay: "2026-02-27" },
        28,
        "en",
      ),
      "Jan 28 – Feb 27",
    );
  } finally {
    process.env.TZ = previous;
  }
});

test("year to date covers every month of a past year", () => {
  const february2027 = new Date("2027-02-10T12:00:00Z");
  assert.equal(budgetYearToDateMonth(2026, 1, february2027), 12);
});

test("year to date covers the months through the current one of this year", () => {
  const february2027 = new Date("2027-02-10T12:00:00Z");
  assert.equal(budgetYearToDateMonth(2027, 1, february2027), 2);
});

test("a year that has not started has no year to date", () => {
  const february2027 = new Date("2027-02-10T12:00:00Z");
  assert.equal(budgetYearToDateMonth(2028, 1, february2027), null);
});

test("year to date reads the current month from the budget's start day", () => {
  // From 25 November a budget whose months start on the 25th is in December.
  assert.equal(
    budgetYearToDateMonth(2026, 25, new Date("2026-11-24T23:00:00Z")),
    11,
  );
  assert.equal(
    budgetYearToDateMonth(2026, 25, new Date("2026-11-25T00:00:00Z")),
    12,
  );
  // From 25 December it is in January of next year: this year is complete.
  const christmas = new Date("2026-12-25T12:00:00Z");
  assert.equal(budgetYearToDateMonth(2026, 25, christmas), 12);
  assert.equal(budgetYearToDateMonth(2027, 25, christmas), 1);
});

test("the year page opens the current budget month, which the start day decides", () => {
  assert.equal(
    budgetYearViewMonth(2026, 25, new Date("2026-11-24T12:00:00Z")),
    11,
  );
  assert.equal(
    budgetYearViewMonth(2026, 25, new Date("2026-11-25T12:00:00Z")),
    12,
  );
  assert.equal(
    budgetYearViewMonth(2026, 1, new Date("2026-11-25T12:00:00Z")),
    11,
  );
  assert.equal(
    budgetYearViewMonth(2026, undefined, new Date("2026-11-25T12:00:00Z")),
    11,
  );
  // From 25 December the current budget month is January of next year.
  assert.equal(
    budgetYearViewMonth(2027, 25, new Date("2026-12-25T12:00:00Z")),
    1,
  );
});

test("the year page keeps today's calendar month for any other year", () => {
  const november25 = new Date("2026-11-25T12:00:00Z");
  assert.equal(budgetYearViewMonth(2025, 25, november25), 11);
  assert.equal(budgetYearViewMonth(2028, 25, november25), 11);
  // On 25 December 2026 is a past budget year.
  assert.equal(
    budgetYearViewMonth(2026, 25, new Date("2026-12-25T12:00:00Z")),
    12,
  );
});
