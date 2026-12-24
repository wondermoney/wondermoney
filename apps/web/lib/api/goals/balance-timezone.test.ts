import { describe, expect, it } from "vitest";

import { withBalanceTimeZone } from "./balance-timezone";

describe("withBalanceTimeZone", () => {
  it("names the zone only when a balance is entered and the zone is known", () => {
    expect(
      withBalanceTimeZone({ currentBalance: 0 }, "Pacific/Auckland"),
    ).toEqual({ currentBalance: 0, timezone: "Pacific/Auckland" });
    expect(
      withBalanceTimeZone(
        { currentBalance: undefined, name: "Card" },
        "Pacific/Auckland",
      ),
    ).not.toHaveProperty("timezone");
  });
});
