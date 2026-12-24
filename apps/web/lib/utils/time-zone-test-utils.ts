import { afterEach, beforeEach } from "vitest";

/** West of UTC, UTC and beyond UTC+12: where a day read in the wrong zone moves. */
export const FAR_ZONES = ["Pacific/Honolulu", "UTC", "Pacific/Tongatapu"];

/** Runs the enclosing block's tests with the browser in `zone`; Node re-reads `TZ` whenever it changes. */
export function inTimeZone(zone: string) {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env.TZ;
    process.env.TZ = zone;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
}
