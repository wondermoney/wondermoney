import assert from "node:assert/strict";

import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";
import { afterEach, beforeAll, test, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  flush: vi.fn(async () => true),
  init: vi.fn(),
  send: vi.fn(async () => ({ statusCode: 200 })),
  startBuffering: vi.fn(),
  stopReplay: vi.fn(async () => {}),
}));
const consent = vi.hoisted(() => ({ crashReports: "granted" as "denied" | "granted" }));
vi.mock("@/lib/analytics/consent", () => ({ getCrashReportsConsent: () => consent.crashReports }));
vi.mock("@sentry/nextjs", () => ({
  init: sentry.init,
  flush: sentry.flush,
  makeFetchTransport: () => ({ send: sentry.send, flush: async () => true }),
  replayIntegration: () => ({ startBuffering: sentry.startBuffering, stop: sentry.stopReplay }),
  captureException: () => {},
  captureMessage: () => {},
  captureRouterTransitionStart: () => {},
}));

import {
  captureRouterTransitionStart,
  gatedTransport,
  initClientSentry,
  isTokenPage,
  scrubBreadcrumb,
  scrubSpan,
  stopClientSentry,
} from "./sentry-client";

let beforeSend: (event: ErrorEvent) => ErrorEvent | null;
let beforeBreadcrumb: (breadcrumb: Breadcrumb) => Breadcrumb;
let beforeSendSpan: unknown;
let transport: ReturnType<typeof gatedTransport>;

beforeAll(() => {
  initClientSentry();
  beforeSend = sentry.init.mock.calls[0][0].beforeSend;
  beforeBreadcrumb = sentry.init.mock.calls[0][0].beforeBreadcrumb;
  beforeSendSpan = sentry.init.mock.calls[0][0].beforeSendSpan;
  assert.equal(sentry.init.mock.calls[0][0].transport, gatedTransport);
  transport = gatedTransport({ url: "https://sentry.example.test/api/1/envelope/", recordDroppedEvent: () => {} });
});

afterEach(() => {
  consent.crashReports = "granted";
  sentry.stopReplay.mockClear();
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
  assert.deepEqual(
    beforeBreadcrumb({ category: "navigation", data: { from: "/en/settings", to: "/en/unsubscribe?token=abc.def" } }),
    { category: "navigation", data: { from: "/en/settings", to: "/en/unsubscribe" } },
  );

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

test("the token pages are told apart from every other page", () => {
  for (const url of [
    "/en/join?token=abc",
    "/pt/unsubscribe?token=abc",
    "https://app.example.test/es/auth/reset?token=abc",
    "/auth/reset?error=INVALID_TOKEN",
    "/en/join",
    "/en/auth/login?next=%2Fen%2Fjoin%3Ftoken%3Dabc",
    "/en/auth/signup?inviteToken=abc",
    "/en/oauth/consent?client_id=abc&scope=mcp%3Aread&sig=def",
    "/oauth/consent",
    "/en/auth/login?next=%2Fen%2Foauth%2Fconsent%3Fclient_id%3Dabc%26sig%3Ddef",
  ]) {
    assert.equal(isTokenPage(url), true, url);
  }
  for (const url of [
    "/en/settings?page=2",
    "/en/accounts?firstRun=1",
    "/en/joined",
    "/en/auth/login",
    "/en/auth/login?next=%2Fen%2Fsettings%3Fpage%3D2",
    "/en/settings/connections/oauth",
    "/",
  ]) {
    assert.equal(isTokenPage(url), false, url);
  }
});

test("the error replay stops when the address turns to a token page, from a navigation or a router transition", () => {
  beforeBreadcrumb({ category: "navigation", data: { from: "/en/settings", to: "/en/accounts?page=2" } });
  captureRouterTransitionStart("/en/settings", "push");
  assert.equal(sentry.stopReplay.mock.calls.length, 0);

  beforeBreadcrumb({ category: "navigation", data: { from: "/en/settings", to: "/en/join?token=abc" } });
  captureRouterTransitionStart("/en/auth/reset?token=abc", "push");
  assert.deepEqual(sentry.stopReplay.mock.calls, [[{ flush: false }], [{ flush: false }]]);
});

test("spans lose a token in their name or in any URL attribute", () => {
  assert.equal(beforeSendSpan, scrubSpan);

  const span = scrubSpan({
    trace_id: "t",
    span_id: "s",
    name: "POST https://api.example.test/v1/household/invites/abc123/accept",
    start_timestamp: 1,
    status: "ok",
    is_segment: false,
    attributes: {
      "http.request.method": "POST",
      "sentry.op": "http.client",
      "url.full": "https://api.example.test/v1/household/invites/abc123/accept",
      "url.path": { value: "/v1/marketing/email-opt-out?token=def456&page=2" },
      "user_agent.original": "Mozilla/5.0 (X11; Linux x86_64)",
      "http.response.status_code": 200,
    },
  });

  assert.equal(span.name, "POST https://api.example.test/v1/household/invites/[token]/accept");
  assert.deepEqual(span.attributes, {
    "http.request.method": "POST",
    "sentry.op": "http.client",
    "url.full": "https://api.example.test/v1/household/invites/[token]/accept",
    "url.path": { value: "/v1/marketing/email-opt-out?page=2" },
    "user_agent.original": "Mozilla/5.0 (X11; Linux x86_64)",
    "http.response.status_code": 200,
  });
});

test("nothing leaves once crash reports are turned off, before Sentry is told and after", async () => {
  const envelope = [{}, []] as unknown as Parameters<typeof transport.send>[0];
  await transport.send(envelope);
  assert.equal(sentry.send.mock.calls.length, 1);

  // Turned off in storage (Settings, or another tab), before `stopClientSentry` has run.
  consent.crashReports = "denied";
  assert.deepEqual(await transport.send(envelope), {});
  assert.deepEqual(beforeBreadcrumb({ category: "console", message: "hello" }), null);

  consent.crashReports = "granted";
  await stopClientSentry();
  assert.deepEqual(await transport.send(envelope), {});
  assert.equal(sentry.send.mock.calls.length, 1);

  initClientSentry();
  await transport.send(envelope);
  assert.equal(sentry.send.mock.calls.length, 2);
});

test("turning crash reports off stops the error replay; turning them on again restarts it on the same client", async () => {
  const inits = sentry.init.mock.calls.length;
  await stopClientSentry();
  await stopClientSentry();
  assert.deepEqual(sentry.stopReplay.mock.calls, [[{ flush: false }]]);

  initClientSentry();
  initClientSentry();
  assert.equal(sentry.init.mock.calls.length, inits);
  assert.equal(sentry.startBuffering.mock.calls.length, 1);
});
