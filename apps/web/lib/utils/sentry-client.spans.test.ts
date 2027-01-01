// @vitest-environment jsdom
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, test, vi } from "vitest";

// The browser SDK that @sentry/nextjs's client build runs on, at its own version, with the
// browser tracing that the Next.js client adds to its default integrations
// (`getDefaultIntegrations` in @sentry/nextjs's client entry, which itself imports `next/router`
// and does not load outside a Next build). Every run is traced: the app samples 80% of traces.
vi.mock("@sentry/nextjs", async () => {
  const { createRequire } = await import("node:module");
  const nextjs = createRequire(import.meta.url).resolve("@sentry/nextjs/package.json");
  const browser = (await import(createRequire(nextjs).resolve("@sentry/browser"))) as typeof import("@sentry/browser");
  return {
    ...browser,
    init: (options: Parameters<typeof browser.init>[0]) =>
      browser.init({
        ...options,
        tracesSampleRate: 1,
        integrations: [...((options?.integrations ?? []) as never[]), browser.browserTracingIntegration()],
      }),
  };
});
vi.mock("@/lib/analytics/consent", () => ({ getCrashReportsConsent: () => "granted" }));
vi.mock("@/lib/instance", () => ({
  instanceConfig: { sentryDsn: "https://public@sentry.example.test/1" },
}));

import * as Sentry from "@sentry/nextjs";

import { initClientSentry } from "./sentry-client";

/** What reached Sentry's ingest endpoint: the raw envelopes. */
const sent: string[] = [];
let server: Server;
let api = "";

beforeAll(async () => {
  // A local stand-in for the API, so XHR and fetch complete and leave their spans.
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
  });

  // The invite email's link opens /join with its token.
  history.replaceState({}, "", "/en/join?token=secret-join");
  initClientSentry();
});

afterAll(async () => {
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

interface SentSpan {
  name: string;
  attributes?: Record<string, { value?: unknown }>;
}

/** Every span in the span envelopes sent so far. */
function sentSpans(): SentSpan[] {
  return sent
    .flatMap((envelope) => envelope.split("\n"))
    .flatMap((line) => {
      try {
        const item = JSON.parse(line) as { items?: SentSpan[] };
        return Array.isArray(item.items) ? item.items : [];
      } catch {
        return [];
      }
    });
}

test("the spans of a page visit that accepts an invite carry no token, in names or URLs", async () => {
  await fetch(`${api}/v1/household/invites/validate?token=secret-lookup`);
  await xhr("POST", `${api}/v1/household/invites/secret-accept/accept`);
  history.pushState({}, "", "/en/unsubscribe?token=secret-unsubscribe");
  await xhr("GET", `${api}/v1/marketing/email-opt-out?token=secret-opt-out`);
  history.pushState({}, "", "/en/settings?page=2");

  // Every request was recorded, scrubbed rather than dropped. The requests belong to two page
  // loads, whose spans are sent as each one ends, so wait until all of them have arrived.
  const accept = `${api}/v1/household/invites/[token]/accept`;
  await vi.waitFor(
    async () => {
      await Sentry.flush(500);
      const urls = sentSpans()
        .map((span) => span.attributes?.["url.full"]?.value)
        .filter((url): url is string => typeof url === "string" && url.startsWith(api));
      assert.ok(urls.includes(accept));
      assert.ok(urls.some((url) => url.startsWith(`${api}/v1/household/invites/validate`)));
      assert.ok(urls.some((url) => url.startsWith(`${api}/v1/marketing/email-opt-out`)));
    },
    { interval: 200, timeout: 8000 },
  );

  assert.deepEqual(sent.join("\n").match(/secret-[a-z-]+/gu), null);
}, 15000);
