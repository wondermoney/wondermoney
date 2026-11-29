import assert from "node:assert/strict";

import { test } from "vitest";

import { inspectEmailOptOut, parseEmailOptOutScope } from "./inspectEmailOptOut";

const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status }));

test("reads the link with a GET that names the token and caches nothing", async () => {
  const calls: Array<{ init?: RequestInit; url: string }> = [];
  const link = await inspectEmailOptOut("a+b.c/d", (url, init) => {
    calls.push({ init, url });
    return json(200, { action: "confirm_email_opt_out", categories: ["BUDGET_ALERTS"], scope: "categories" });
  });

  assert.deepEqual(link, { categories: ["BUDGET_ALERTS"], scope: "categories", status: "valid" });
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/v1\/marketing\/email-opt-out\?token=a%2Bb\.c%2Fd$/u);
  assert.equal(calls[0]!.init?.method ?? "GET", "GET");
  assert.equal(calls[0]!.init?.cache, "no-store");
});

test("an expired or invalid token (400) is invalid; any other failure is unavailable", async () => {
  assert.deepEqual(await inspectEmailOptOut("t", () => json(400, { message: "INVALID_EMAIL_OPT_OUT_TOKEN" })), { status: "invalid" });
  assert.deepEqual(await inspectEmailOptOut("t", () => json(429, {})), { status: "unavailable" });
  assert.deepEqual(await inspectEmailOptOut("t", () => json(503, {})), { status: "unavailable" });
  assert.deepEqual(await inspectEmailOptOut("t", () => Promise.reject(new Error("ECONNREFUSED"))), { status: "unavailable" });
});

test("the account-wide scope, and unknown categories dropped", () => {
  assert.deepEqual(parseEmailOptOutScope({ scope: "all" }), { scope: "all", status: "valid" });
  assert.deepEqual(
    parseEmailOptOutScope({ categories: ["WEEKLY_INSIGHTS", "SOMETHING_NEW", 7], scope: "categories" }),
    { categories: ["WEEKLY_INSIGHTS"], scope: "categories", status: "valid" },
  );
  assert.deepEqual(parseEmailOptOutScope(null), { status: "unavailable" });
});
