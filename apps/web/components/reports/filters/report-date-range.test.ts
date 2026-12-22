/**
 * Every range the reports page sends must be one the API accepts: it refuses a
 * span over `MAX_REPORT_RANGE_DAYS` with a 400, which left "All time" (then
 * 2000-01-01 onwards) showing every report's error state.
 *
 * `isReportRangeAllowed` is the function the API's `reportFiltersSchema` runs,
 * so checking against it checks against the API's rule.
 */

import {
  isReportRangeAllowed,
  MAX_REPORT_RANGE_DAYS,
} from "@wondermoney/shared/report-range";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  allTimeDateRange,
  buildReportFilters,
  detectPresetForRange,
  getPresetDateRange,
} from "./useReportFilters";

describe.each(["Europe/Lisbon", "America/New_York", "Australia/Sydney"])(
  "the report date range in %s",
  (zone) => {
    let originalZone: string | undefined;
    beforeEach(() => {
      originalZone = process.env.TZ;
      process.env.TZ = zone;
    });
    afterEach(() => {
      vi.useRealTimers();
      if (originalZone === undefined) delete process.env.TZ;
      else process.env.TZ = originalZone;
    });

    it("falls back for an impossible date embedded in a report link", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 3, 5, 12));
      const to = new Date(2026, 3, 5, 23, 59, 59, 999).toISOString();
      const params = new URLSearchParams({ from: "2026-02-30T00:00:00.000Z", to });
      const defaults = buildReportFilters(new URLSearchParams({ to }), zone);
      expect(buildReportFilters(params, zone).fromDate).toBe(defaults.fromDate);
    });

    it("reads a date-only link as whole days in the viewer's calendar", () => {
      const filters = buildReportFilters(new URLSearchParams({ from: "2026-03-08", to: "2026-03-08" }), zone);

      expect(filters.fromDate).toBe(new Date(2026, 2, 8).toISOString());
      expect(filters.toDate).toBe(new Date(2026, 2, 8, 23, 59, 59, 999).toISOString());
    });

    it("anchors the fallback start to the linked end even for an old report", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 22, 12));
      const filters = buildReportFilters(new URLSearchParams({ to: "2025-03-31" }), zone);
      expect(filters.fromDate).toBe(new Date(2024, 11, 31).toISOString());
      expect(filters.toDate).toBe(new Date(2025, 2, 31, 23, 59, 59, 999).toISOString());
      expect(isReportRangeAllowed(filters.fromDate, filters.toDate)).toBe(true);
    });

    it("recovers a link with a start after its end", () => {
      const filters = buildReportFilters(
        new URLSearchParams({ from: "2026-09-10", to: "2026-09-01" }),
        zone,
      );
      expect(filters.fromDate).toBe(new Date(2026, 5, 1).toISOString());
      expect(isReportRangeAllowed(filters.fromDate, filters.toDate)).toBe(true);
    });

    it("sends an All time range the API accepts, whatever day it is", () => {
      for (let offset = 0; offset < 366; offset += 1) {
        const now = new Date(2026, 0, 1 + offset, 12);
        const range = getPresetDateRange("allTime", now);
        const filters = buildReportFilters(
          new URLSearchParams({
            from: range.from.toISOString(),
            to: range.to.toISOString(),
          }),
          zone,
        );

        expect(isReportRangeAllowed(filters.fromDate, filters.toDate)).toBe(
          true,
        );
        expect(filters.fromDate).toBe(range.from.toISOString());
      }
    });

    it("starts All time at the beginning of a day about ten years back and ends it today", () => {
      const now = new Date(2026, 11, 14, 9, 30);
      const range = allTimeDateRange(now);

      expect(range.from).toEqual(
        new Date(2026, 11, 14 - (MAX_REPORT_RANGE_DAYS - 1)),
      );
      expect(range.to).toEqual(new Date(2026, 11, 14, 23, 59, 59, 999));
      expect(detectPresetForRange(range, now)).toBe("allTime");
    });

    it("moves the start of an over-long link or hand-picked range to the earliest day allowed", () => {
      const now = new Date();
      const allTime = allTimeDateRange(now);
      const filters = buildReportFilters(
        new URLSearchParams({
          from: new Date(2000, 0, 1).toISOString(),
          to: allTime.to.toISOString(),
        }),
        zone,
      );

      expect(filters.fromDate).toBe(allTime.from.toISOString());
      expect(filters.toDate).toBe(allTime.to.toISOString());
      expect(isReportRangeAllowed(filters.fromDate, filters.toDate)).toBe(true);
      expect(
        detectPresetForRange({
          from: new Date(filters.fromDate),
          to: new Date(filters.toDate),
        }),
      ).toBe("allTime");
    });

    it("leaves a range within the limit as it was picked", () => {
      const from = new Date(2024, 2, 3).toISOString();
      const to = new Date(2026, 7, 17, 23, 59, 59, 999).toISOString();
      const filters = buildReportFilters(
        new URLSearchParams({ from, to }),
        zone,
      );

      expect(filters.fromDate).toBe(from);
      expect(filters.toDate).toBe(to);
    });

    it("keeps a short range from before the All time start, since the limit is on length, not age", () => {
      const from = new Date(2014, 4, 1).toISOString();
      const to = new Date(2014, 5, 30, 23, 59, 59, 999).toISOString();
      const filters = buildReportFilters(
        new URLSearchParams({ from, to }),
        zone,
      );

      expect(filters.fromDate).toBe(from);
      expect(filters.toDate).toBe(to);
      expect(isReportRangeAllowed(filters.fromDate, filters.toDate)).toBe(true);
    });
  },
);
