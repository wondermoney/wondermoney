import assert from "node:assert/strict";

import type { ErrorEvent } from "@sentry/nextjs";
import { beforeAll, test, vi } from "vitest";

const sentry = vi.hoisted(() => ({ init: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  init: sentry.init,
  replayIntegration: () => ({}),
  captureException: () => {},
  captureMessage: () => {},
  captureRouterTransitionStart: () => {},
}));

import { initClientSentry, scrubBreadcrumb } from "./sentry-client";

let beforeSend: (event: ErrorEvent) => ErrorEvent | null;
let beforeBreadcrumb: unknown;

beforeAll(() => {
  initClientSentry();
  beforeSend = sentry.init.mock.calls[0][0].beforeSend;
  beforeBreadcrumb = sentry.init.mock.calls[0][0].beforeBreadcrumb;
});

const BRIDGE_NOISE =
  "undefined is not an object (evaluating 'window.webkit.messageHandlers')";

function errorEvent(type: string, value: string): ErrorEvent {
  return { type: undefined, exception: { values: [{ type, value }] } };
}

test("the iOS in-app-browser bridge error injected by third-party code is not reported", () => {
  assert.equal(beforeSend(errorEvent("TypeError", BRIDGE_NOISE)), null);
});

test("every other error is still reported", () => {
  const ours = errorEvent("TypeError", "undefined is not an object (evaluating 'account.balance')");
  const sameTextOtherType = errorEvent("Error", BRIDGE_NOISE);

  assert.equal(beforeSend(ours), ours);
  assert.equal(beforeSend(sameTextOtherType), sameTextOtherType);
});

test("breadcrumbs keep no query string but paging, and no fragment", () => {
  assert.equal(beforeBreadcrumb, scrubBreadcrumb);

  const navigation = scrubBreadcrumb({
    category: "navigation",
    data: { from: "/en/unsubscribe?token=abc.def", to: "/en/settings?tab=notifications#top" },
  });
  assert.deepEqual(navigation.data, { from: "/en/unsubscribe", to: "/en/settings" });

  const fetch = scrubBreadcrumb({
    category: "fetch",
    data: {
      method: "GET",
      status_code: 200,
      url: "https://api.example.test/v1/marketing/email-opt-out?token=abc.def&page=2&Sort=date",
    },
  });
  assert.deepEqual(fetch.data, {
    method: "GET",
    status_code: 200,
    url: "https://api.example.test/v1/marketing/email-opt-out?page=2&Sort=date",
  });

  const console = { category: "console", message: "hello" };
  assert.equal(scrubBreadcrumb(console), console);
});
