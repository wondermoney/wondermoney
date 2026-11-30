import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { webAnalyticsEnvironment } from "./super-properties";

describe("the web app's analytics environment", () => {
  it("is the Vercel deployment's: production, staging for previews, development locally", () => {
    assert.equal(webAnalyticsEnvironment({ vercelEnv: "production", nodeEnv: "production" }), "production");
    assert.equal(webAnalyticsEnvironment({ vercelEnv: "preview", nodeEnv: "production" }), "staging");
    assert.equal(webAnalyticsEnvironment({ vercelEnv: "development", nodeEnv: "development" }), "development");
  });

  it("is production for a production build outside Vercel, such as the self-hosting image", () => {
    assert.equal(webAnalyticsEnvironment({ vercelEnv: undefined, nodeEnv: "production" }), "production");
    assert.equal(webAnalyticsEnvironment({ vercelEnv: undefined, nodeEnv: "development" }), "development");
    assert.equal(webAnalyticsEnvironment({ vercelEnv: undefined, nodeEnv: undefined }), "development");
  });
});
