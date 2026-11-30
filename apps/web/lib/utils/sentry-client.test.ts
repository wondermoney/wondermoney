import assert from "node:assert/strict";

import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, beforeAll, test, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  close: vi.fn(async () => true),
  init: vi.fn(),
  stopReplay: vi.fn(async () => {}),
}));
const consent = vi.hoisted(() => ({ crashReports: "granted" as "denied" | "granted" }));
vi.mock("@/lib/analytics/consent", () => ({ getCrashReportsConsent: () => consent.crashReports }));
vi.mock("@sentry/nextjs", () => ({
  init: sentry.init,
  getClient: () => ({ close: sentry.close }),
  getReplay: () => ({ stop: sentry.stopReplay }),
  replayIntegration: () => ({}),
  captureException: () => {},
  captureMessage: () => {},
  captureRouterTransitionStart: () => {},
}));

import { initClientSentry, scrubBreadcrumb, stopClientSentry } from "./sentry-client";

let beforeSend: (event: ErrorEvent) => ErrorEvent | null;
let beforeBreadcrumb: unknown;
let beforeSendTransaction: (event: { type: "transaction" }) => unknown;

beforeAll(() => {
  initClientSentry();
  beforeSend = sentry.init.mock.calls[0][0].beforeSend;
  beforeBreadcrumb = sentry.init.mock.calls[0][0].beforeBreadcrumb;
  beforeSendTransaction = sentry.init.mock.calls[0][0].beforeSendTransaction;
});

afterEach(() => {
  consent.crashReports = "granted";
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
  assert.deepEqual(scrubBreadcrumb(console), console);
});

test("an invite token in an API path is replaced; the public lookup's fixed path is kept", () => {
  const accept = scrubBreadcrumb({
    category: "xhr",
    data: { method: "POST", url: "https://api.example.test/v1/household/invites/abc123/accept" },
  });
  assert.equal(accept.data?.url, "https://api.example.test/v1/household/invites/[token]/accept");

  const lookup = scrubBreadcrumb({
    category: "fetch",
    data: { method: "GET", url: "/v1/household/invites/validate?token=abc123" },
  });
  assert.equal(lookup.data?.url, "/v1/household/invites/validate");

  // The routes that name an invite by its id keep it: there is no secret in them.
  for (const url of ["/v1/household/invites/123", "/v1/household/invites/123/resend", "/v1/household/invites"]) {
    assert.equal(scrubBreadcrumb({ category: "xhr", data: { method: "POST", url } }).data?.url, url);
  }
});

test("a URL written into a console message or a logged string loses its token too", () => {
  const logged = scrubBreadcrumb({
    category: "console",
    data: {
      arguments: ["opened https://app.example.test/en/join?token=abc123#x and /en/unsubscribe?token=def456", 42],
      logger: "console",
    },
    message: "opened https://app.example.test/en/join?token=abc123#x and /en/unsubscribe?token=def456 42",
  });

  assert.equal(logged.message, "opened https://app.example.test/en/join and /en/unsubscribe 42");
  assert.deepEqual(logged.data?.arguments, ["opened https://app.example.test/en/join and /en/unsubscribe", 42]);
  assert.equal(
    scrubBreadcrumb({ category: "console", message: "50 / 100 done, see /en/settings?page=2" }).message,
    "50 / 100 done, see /en/settings?page=2",
  );
});

test("nothing is reported once crash reports are turned off, errors or traces", () => {
  const error = errorEvent("TypeError", "undefined is not an object (evaluating 'account.balance')");
  const trace = { type: "transaction" as const };
  assert.equal(beforeSendTransaction(trace), trace);

  consent.crashReports = "denied";

  assert.equal(beforeSend(error), null);
  assert.equal(beforeSendTransaction(trace), null);
});

test("turning crash reports off closes the client and its error replay, and turning them on starts it again", async () => {
  const inits = sentry.init.mock.calls.length;
  await stopClientSentry();
  assert.equal(sentry.stopReplay.mock.calls.length, 1);
  assert.equal(sentry.close.mock.calls.length, 1);

  initClientSentry();
  initClientSentry();
  assert.equal(sentry.init.mock.calls.length, inits + 1);
});
