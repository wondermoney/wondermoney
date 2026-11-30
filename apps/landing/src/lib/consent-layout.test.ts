import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("analytics settings layout contract", () => {
  it("mounts the analytics settings after the page content on every page, with no banner", () => {
    const layout = readFileSync("src/layouts/Layout.astro", "utf8");

    const settingsPosition = layout.indexOf("<AnalyticsSettings");
    const contentPosition = layout.indexOf("<slot />");

    expect(settingsPosition).toBeGreaterThan(-1);
    expect(contentPosition).toBeLessThan(settingsPosition);
    expect(layout).not.toContain("ConsentBanner");
    expect(layout).not.toContain('class="flex h-dvh flex-col"');
    expect(layout).not.toContain("overflow-y-auto");
  });
});
