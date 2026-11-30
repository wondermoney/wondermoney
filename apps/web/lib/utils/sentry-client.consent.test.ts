// @vitest-environment jsdom
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, test, vi } from "vitest";

// The browser SDK that @sentry/nextjs's client build runs on, at its own version, with its real
// error replay, its transport and the browser tracing that the Next.js client adds to its default
// integrations (the Next.js client entry imports `next/router`, which does not load outside a
// Next build). Every run is traced: the app samples 80% of traces.
vi.mock("@sentry/nextjs", async () => {
  const { createRequire } = await import("node:module");
  const nextjs = createRequire(import.meta.url).resolve("@sentry/nextjs/package.json");
  const browser = (await import(createRequire(nextjs).resolve("@sentry/browser"))) as typeof import("@sentry/browser");
  return {
    ...browser,
    captureRouterTransitionStart: () => {},
    init: (options: Parameters<typeof browser.init>[0]) =>
      browser.init({
        ...options,
        tracesSampleRate: 1,
        integrations: [...((options?.integrations ?? []) as never[]), browser.browserTracingIntegration()],
      }),
  };
});
vi.mock("@/lib/instance", () => ({
  instanceConfig: { sentryDsn: "https://public@sentry.example.test/1" },
}));

import * as Sentry from "@sentry/nextjs";

import { setCrashReportsConsent } from "@/lib/analytics/consent";

import { initClientSentry, stopClientSentry } from "./sentry-client";

/** What reached Sentry's ingest endpoint: the raw envelopes. */
const sent: string[] = [];
let server: Server;
let api = "";

beforeAll(async () => {
  // A local stand-in for the API, so XHR completes and leaves its span.
  server = createServer((_req, res) => {
    res.writeHead(200, {
      "access-control-allow-headers": "*",
      "access-control-allow-origin": "*",
      "content-type": "application/json",
    });
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  api = `http://localhost:${(server.address() as AddressInfo).port}`;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("sentry.example.test")) {
      const body = init?.body;
      sent.push(typeof body === "string" ? body : new TextDecoder().decode(body as Uint8Array));
      return new Response("{}", { status: 200 });
    }
    return realFetch(input, init);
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

  window.localStorage.clear();
  history.replaceState({}, "", "/en/settings");
  document.body.innerHTML = `<a href="/en/accounts">Accounts</a>`;
  initClientSentry();
});

afterAll(async () => {
  delete (process as { type?: string }).type;
  vi.useRealTimers();
  await Sentry.close();
  await new Promise((resolve) => server.close(resolve));
});

function xhr(method: string, url: string) {
  return new Promise<void>((resolve) => {
    const request = new XMLHttpRequest();
    request.open(method, url);
    request.onloadend = () => resolve();
    request.send();
  });
}

/** The type of every item in the envelopes sent so far: `event`, `span`, `replay_event`, … */
function itemTypes(): string[] {
  return sent
    .flatMap((envelope) => envelope.split("\n"))
    .flatMap((line) => {
      try {
        const header = JSON.parse(line) as { type?: unknown };
        return typeof header.type === "string" ? [header.type] : [];
      } catch {
        return [];
      }
    });
}

/** Every span URL sent so far. */
function spanUrls(): string[] {
  return sent
    .flatMap((envelope) => envelope.split("\n"))
    .flatMap((line) => {
      try {
        const item = JSON.parse(line) as { items?: { attributes?: Record<string, { value?: unknown }> }[] };
        return Array.isArray(item.items) ? item.items : [];
      } catch {
        return [];
      }
    })
    .map((span) => span.attributes?.["url.full"]?.value)
    .filter((url): url is string => typeof url === "string");
}

/** An error ten seconds after the replay started, a request, and time for all of it to be sent. */
async function errorAndRequest(path: string) {
  vi.setSystemTime(Date.now() + 10_000);
  await xhr("GET", `${api}${path}`);
  Sentry.captureException(new Error(`broke at ${path}`));
  await Sentry.flush(2000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await Sentry.flush(2000);
}

test("with crash reports on, an error, the replay around it and the spans are sent", async () => {
  await errorAndRequest("/v1/on");

  await vi.waitFor(
    async () => {
      await Sentry.flush(500);
      assert.ok(itemTypes().includes("replay_event"));
      assert.ok(spanUrls().includes(`${api}/v1/on`));
    },
    { interval: 200, timeout: 8000 },
  );
  assert.ok(itemTypes().includes("event"));
}, 15000);

test("with crash reports turned off, before Sentry is told, no envelope of any kind is sent", async () => {
  sent.length = 0;
  // Settings, or another tab, stored the choice; CrashReportsInit has not stopped Sentry yet.
  setCrashReportsConsent("denied");
  // Recording: the replay of the error above, which goes on as the session's replay.
  assert.equal(Sentry.getReplay()?.getRecordingMode(), "session");

  await errorAndRequest("/v1/off-stored");
  // What the SDK does with the buffered replay once an error is sent: send it.
  await Sentry.getReplay()?.flush({ continueRecording: false });
  await Sentry.flush(2000);

  assert.deepEqual(sent, []);
}, 15000);

test("with crash reports off and Sentry told, no envelope of any kind is sent, and the replay stops", async () => {
  sent.length = 0;
  await stopClientSentry();
  assert.equal(Sentry.getReplay()?.getRecordingMode(), undefined);

  await errorAndRequest("/v1/off-stopped");
  Sentry.captureMessage("still off");
  // A request whose span ends while crash reports are off and waits in the SDK's span buffer,
  // which sends every five seconds. Under jsdom an XHR span ends a few hundred milliseconds after
  // the response.
  const ended = new Promise<void>((resolve) => {
    Sentry.getClient()?.on("afterSpanEnd", (span) => {
      if (JSON.stringify(Sentry.spanToJSON(span)).includes("/v1/off-buffered")) resolve();
    });
  });
  await xhr("GET", `${api}/v1/off-buffered`);
  await ended;

  assert.deepEqual(sent, []);
}, 15000);

test("turned on again in the same page, the replay buffers again and nothing from while it was off is sent", async () => {
  sent.length = 0;
  setCrashReportsConsent("granted");
  initClientSentry();
  assert.equal(Sentry.getReplay()?.getRecordingMode(), "buffer");

  await errorAndRequest("/v1/on-again");

  await vi.waitFor(
    async () => {
      await Sentry.flush(500);
      assert.ok(itemTypes().includes("replay_event"));
      assert.ok(spanUrls().includes(`${api}/v1/on-again`));
    },
    { interval: 200, timeout: 8000 },
  );
  assert.ok(itemTypes().includes("event"));
  assert.deepEqual(sent.join("\n").match(/\/v1\/off-[a-z]+|broke at \/v1\/off|still off/gu), null);
}, 15000);
