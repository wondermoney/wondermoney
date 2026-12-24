import assert from "node:assert/strict";

import { describe, test } from "vitest";

import { inTimeZone } from "@/lib/utils/time-zone-test-utils";

import { monthKeyDateRange } from "./MonthPicker";

describe.each([
  "Pacific/Honolulu",
  "America/St_Johns",
  "UTC",
  "Pacific/Tongatapu",
])("with the browser in %s", (zone) => {
  inTimeZone(zone);

  test("a month is the one of the calendar asked for", () => {
    assert.deepEqual(monthKeyDateRange("2026-07", "Europe/Lisbon"), {
      fromDate: "2026-06-30T23:00:00.000Z",
      toDate: "2026-07-31T22:59:59.999Z",
    });
    // The clocks go back on 25 October, so the month ends on another offset than it starts.
    assert.deepEqual(monthKeyDateRange("2026-10", "Europe/Lisbon"), {
      fromDate: "2026-09-30T23:00:00.000Z",
      toDate: "2026-10-31T23:59:59.999Z",
    });
    assert.deepEqual(monthKeyDateRange("2026-12", "Pacific/Tongatapu"), {
      fromDate: "2026-11-30T11:00:00.000Z",
      toDate: "2026-12-31T10:59:59.999Z",
    });
  });

  test("the browser's own calendar gives its local month", () => {
    assert.deepEqual(monthKeyDateRange("2026-07", zone), {
      fromDate: new Date(2026, 6, 1).toISOString(),
      toDate: new Date(2026, 6, 31, 23, 59, 59, 999).toISOString(),
    });
  });
});

test("a month whose first midnight the clocks skip starts at its first instant", () => {
  // Asunción went from 00:00 to 01:00 on 1 October 2023.
  assert.deepEqual(monthKeyDateRange("2023-10", "America/Asuncion"), {
    fromDate: "2023-10-01T04:00:00.000Z",
    toDate: "2023-11-01T02:59:59.999Z",
  });
  assert.equal(
    monthKeyDateRange("2023-09", "America/Asuncion").toDate,
    "2023-10-01T03:59:59.999Z",
  );
  // Havana's go back over it on 1 November 2026: the month starts at the first of the two.
  assert.equal(
    monthKeyDateRange("2026-11", "America/Havana").fromDate,
    "2026-11-01T04:00:00.000Z",
  );
});
