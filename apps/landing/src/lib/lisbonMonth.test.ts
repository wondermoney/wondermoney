import { expect, it } from "vitest";
import { lisbonMonth } from "./lisbonMonth";

it.each([
  ["the last minute of a winter month", "2027-01-31T23:59:59Z", "2027-01"],
  ["the first minute of the next", "2027-02-01T00:00:00Z", "2027-02"],
  ["the last minute of the year", "2026-12-31T23:59:59Z", "2026-12"],
  ["the first minute of the next year", "2027-01-01T00:00:00Z", "2027-01"],
  // Summer time: midnight in Lisbon is 23:00 UTC.
  ["the last minute of a summer month", "2027-06-30T22:59:59Z", "2027-06"],
  ["the first minute of the next summer month", "2027-06-30T23:00:00Z", "2027-07"],
])("gives the month in Lisbon at %s", (_, instant, month) => {
  expect(lisbonMonth(new Date(instant))).toBe(month);
});
