// @vitest-environment jsdom
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, test, vi } from "vitest";

// The browser SDK that @sentry/nextjs's client build runs on, at its own version. The Next.js
// client entry itself imports `next/router`, which does not load outside a Next build; the
// breadcrumbs, their hooks and the event pipeline are the browser SDK's.
vi.mock("@sentry/nextjs", async () => {
  const { createRequire } = await import("node:module");
  const nextjs = createRequire(import.meta.url).resolve("@sentry/nextjs/package.json");
  return await import(createRequire(nextjs).resolve("@sentry/browser"));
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
  // A local stand-in for the API, so XHR and fetch complete and leave their breadcrumbs.
  server = createServer((_req, res) => {
    res.writeHead(200, { "access-control-allow-origin": "*", "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  api = `http://localhost:${(server.address() as AddressInfo).port}`;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("sentry.example.test")) {
      sent.push(String(init?.body));
      return new Response("{}", { status: 200 });
    }
    return realFetch(input, init);
  }) as typeof fetch;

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

test("an error captured after visiting the token pages carries no token in any breadcrumb", async () => {
  history.pushState({}, "", "/en/join?token=secret-join");
  await fetch(`${api}/v1/household/invites/validate?token=secret-lookup`);
  await xhr("POST", `${api}/v1/household/invites/secret-accept/accept`);
  history.pushState({}, "", "/en/unsubscribe?token=secret-unsubscribe");
  await xhr("GET", `${api}/v1/marketing/email-opt-out?token=secret-opt-out`);
  history.pushState({}, "", "/en/auth/reset?token=secret-reset#top");
  history.pushState({}, "", "/en/auth/login?inviteToken=secret-login");
  console.log(`opened ${window.location.origin}/en/join?token=secret-console`);
  history.pushState({}, "", "/en/settings?page=2");

  Sentry.captureException(new Error("something broke"));
  await Sentry.flush(2000);

  const envelope = sent.join("\n");
  const event = JSON.parse(envelope.split("\n").find((line) => line.includes('"breadcrumbs"')) ?? "{}") as {
    breadcrumbs?: { category?: string; data?: Record<string, unknown>; message?: string }[];
  };
  const crumbs = event.breadcrumbs ?? [];

  assert.deepEqual(envelope.match(/secret-[a-z-]+/gu), null);
  // Every kind was recorded, scrubbed rather than dropped.
  assert.deepEqual(
    crumbs.filter((crumb) => crumb.category === "navigation").map((crumb) => crumb.data?.to),
    ["/en/join", "/en/unsubscribe", "/en/auth/reset", "/en/auth/login", "/en/settings?page=2"],
  );
  assert.deepEqual(
    crumbs.filter((crumb) => crumb.category === "fetch" || crumb.category === "xhr").map((crumb) => crumb.data?.url),
    [
      `${api}/v1/household/invites/validate`,
      `${api}/v1/household/invites/[token]/accept`,
      `${api}/v1/marketing/email-opt-out`,
    ],
  );
  assert.ok(crumbs.some((crumb) => crumb.category === "console" && crumb.message === `opened ${window.location.origin}/en/join`));
});
