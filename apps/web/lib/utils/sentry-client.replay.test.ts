// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterAll, beforeAll, test, vi } from "vitest";

// The browser SDK that @sentry/nextjs's client build runs on, at its own version, with its real
// error replay. The Next.js client entry itself imports `next/router`, which does not load outside
// a Next build; its router hook only starts a navigation span, which this test does not need.
vi.mock("@sentry/nextjs", async () => {
  const { createRequire } = await import("node:module");
  const nextjs = createRequire(import.meta.url).resolve("@sentry/nextjs/package.json");
  const browser = (await import(createRequire(nextjs).resolve("@sentry/browser"))) as typeof import("@sentry/browser");
  return { ...browser, captureRouterTransitionStart: () => {} };
});
vi.mock("@/lib/analytics/consent", () => ({ getCrashReportsConsent: () => "granted" }));
vi.mock("@/lib/instance", () => ({
  instanceConfig: { sentryDsn: "https://public@sentry.example.test/1" },
}));

import * as Sentry from "@sentry/nextjs";

import { captureRouterTransitionStart, initClientSentry } from "./sentry-client";

/** What reached Sentry's ingest endpoint: the raw envelopes. */
const sent: string[] = [];

beforeAll(async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("sentry.example.test")) {
      const body = init?.body;
      sent.push(typeof body === "string" ? body : new TextDecoder().decode(body as Uint8Array));
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  // Only the clock moves forward by hand: Sentry sends no replay shorter than five seconds.
  vi.useFakeTimers({ toFake: ["Date"] });
  // The replay starts only in a browser, and jsdom runs in Node: the SDK lets a Node process
  // through as a browser when it is an Electron renderer.
  (process as { type?: string }).type = "renderer";
  // The replay sends the recording around an error from a timer that Sentry takes from a
  // throwaway iframe once its own wrapper has replaced the page's `setTimeout`, and a removed jsdom
  // iframe never fires its timers. Hand the SDK the page's timer as the native one first.
  const { createRequire } = await import("node:module");
  const nextjs = createRequire(import.meta.url).resolve("@sentry/nextjs/package.json");
  const utils = createRequire(nextjs)("@sentry/browser-utils") as {
    getNativeImplementation: (name: "setTimeout") => unknown;
  };
  const pageSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = Object.assign((...args: Parameters<typeof setTimeout>) => pageSetTimeout(...args), {
    toString: () => "function setTimeout() { [native code] }",
  }) as typeof setTimeout;
  utils.getNativeImplementation("setTimeout");
  globalThis.setTimeout = pageSetTimeout;

  // The unsubscribe email's link opens the page with its token.
  history.replaceState({}, "", "/en/unsubscribe?token=secret-unsubscribe");
  document.body.innerHTML = `<a href="/en/unsubscribe?token=secret-unsubscribe-link">Unsubscribe</a>`;
  initClientSentry();
});

afterAll(async () => {
  delete (process as { type?: string }).type;
  vi.useRealTimers();
  await Sentry.close();
});

function replaysSent(): string[] {
  return sent.filter((envelope) => envelope.includes('"type":"replay_event"'));
}

function tokensSent(): RegExpMatchArray | null {
  return sent.join("\n").match(/secret-[a-z-]+/gu);
}

/** An error ten seconds after the page started recording, and time for its replay to be sent. */
async function captureErrorLater(message: string) {
  vi.setSystemTime(Date.now() + 10_000);
  Sentry.captureException(new Error(message));
  await Sentry.flush(2000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await Sentry.flush(2000);
}

/** What a fresh page load on an ordinary page does: start buffering a replay for errors. */
function loadOrdinaryPage() {
  history.pushState({}, "", "/en/settings?page=2");
  document.body.innerHTML = `<a href="/en/accounts">Accounts</a>`;
  Sentry.getReplay()?.startBuffering();
  assert.equal(Sentry.getReplay()?.getRecordingMode(), "buffer");
}

test("a page opened with a token in its address records no replay", async () => {
  assert.equal(Sentry.getReplay()?.getRecordingMode(), undefined);

  await captureErrorLater("broke on the unsubscribe page");

  assert.ok(sent.some((envelope) => envelope.includes('"type":"event"')));
  assert.deepEqual(replaysSent(), []);
  assert.deepEqual(tokensSent(), null);
});

test("on an ordinary page an error sends the replay around it", async () => {
  sent.length = 0;
  loadOrdinaryPage();

  await captureErrorLater("broke on the settings page");

  await vi.waitFor(() => assert.equal(replaysSent().length, 1), { interval: 100, timeout: 3000 });
  assert.deepEqual(tokensSent(), null);
});

test("moving to a token page stops the replay, and nothing recorded there or before is sent", async () => {
  sent.length = 0;
  // Next.js renders the page and updates the address in the same task; the recorder sees the new
  // page's elements only after it.
  document.body.innerHTML = `<a href="/en/auth/login?next=%2Fen%2Fjoin%3Ftoken%3Dsecret-join-link">Sign in to accept</a>`;
  history.pushState({}, "", "/en/join?token=secret-join");

  assert.equal(Sentry.getReplay()?.getRecordingMode(), undefined);
  await captureErrorLater("broke on the join page");

  assert.ok(sent.some((envelope) => envelope.includes('"type":"event"')));
  assert.deepEqual(replaysSent(), []);
  assert.deepEqual(tokensSent(), null);
});

test("a client-side navigation to a token page stops the replay before the page renders", async () => {
  loadOrdinaryPage();
  sent.length = 0;

  captureRouterTransitionStart("/en/auth/reset?token=secret-reset", "push");

  assert.equal(Sentry.getReplay()?.getRecordingMode(), undefined);
  history.pushState({}, "", "/en/auth/reset?token=secret-reset");
  await captureErrorLater("broke on the reset page");
  assert.deepEqual(replaysSent(), []);
  assert.deepEqual(tokensSent(), null);
});
