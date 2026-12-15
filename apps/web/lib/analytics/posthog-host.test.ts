import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { POSTHOG_DIRECT_HOST, POSTHOG_PROXY_HOST, posthogApiHost } from "./posthog-host";

describe("the PostHog address", () => {
  it("is wonder.money's proxy for the hosted app and its staging hosts", () => {
    assert.equal(posthogApiHost("app.wonder.money"), POSTHOG_PROXY_HOST);
    assert.equal(posthogApiHost("staging.app.wonder.money"), POSTHOG_PROXY_HOST);
    assert.equal(posthogApiHost("App.Wonder.Money"), POSTHOG_PROXY_HOST);
  });

  it("is PostHog itself for a self-hosted instance or a dev server", () => {
    assert.equal(posthogApiHost("money.example.com"), POSTHOG_DIRECT_HOST);
    assert.equal(posthogApiHost("notwonder.money"), POSTHOG_DIRECT_HOST);
    assert.equal(posthogApiHost("localhost"), POSTHOG_DIRECT_HOST);
  });
});
