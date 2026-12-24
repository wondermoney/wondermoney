import assert from "node:assert/strict";

import { afterEach, beforeEach, describe, test } from "vitest";

import { monthKeyDateRange } from "./MonthPicker";

describe.each([
  "Pacific/Honolulu",
  "America/St_Johns",
  "UTC",
  "Pacific/Tongatapu",
])("with the browser in %s", (zone) => {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env.TZ;
    process.env.TZ = zone;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });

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
