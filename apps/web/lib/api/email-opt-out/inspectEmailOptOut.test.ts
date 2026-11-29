import assert from "node:assert/strict";

import { test, vi } from "vitest";

vi.mock("../api", () => ({ default: { get: () => Promise.reject(new Error("unused")) } }));

import { inspectEmailOptOut, parseEmailOptOutScope } from "./inspectEmailOptOut";

const failing = (status?: number) => ({
  get: () => Promise.reject(Object.assign(new Error("failed"), status ? { response: { status } } : {})),
});

test("reads the link with one GET that names the token", async () => {
  const urls: string[] = [];
  const link = await inspectEmailOptOut("a+b.c/d", {
    get: (url) => {
      urls.push(url);
      return Promise.resolve({ data: { action: "confirm_email_opt_out", categories: ["BUDGET_ALERTS"], scope: "categories" } });
    },
  });

  assert.deepEqual(link, { categories: ["BUDGET_ALERTS"], scope: "categories", status: "valid" });
  assert.deepEqual(urls, ["/v1/marketing/email-opt-out?token=a%2Bb.c%2Fd"]);
});

test("an expired or invalid token (400) is invalid; a rate limit, an outage or no answer is unavailable", async () => {
  assert.deepEqual(await inspectEmailOptOut("t", failing(400)), { status: "invalid" });
  assert.deepEqual(await inspectEmailOptOut("t", failing(429)), { status: "unavailable" });
  assert.deepEqual(await inspectEmailOptOut("t", failing(503)), { status: "unavailable" });
  assert.deepEqual(await inspectEmailOptOut("t", failing()), { status: "unavailable" });
});

test("the account-wide scope, and unknown categories dropped", () => {
  assert.deepEqual(parseEmailOptOutScope({ scope: "all" }), { scope: "all", status: "valid" });
  assert.deepEqual(
    parseEmailOptOutScope({ categories: ["WEEKLY_INSIGHTS", "SOMETHING_NEW", 7], scope: "categories" }),
    { categories: ["WEEKLY_INSIGHTS"], scope: "categories", status: "valid" },
  );
  assert.deepEqual(parseEmailOptOutScope(null), { status: "unavailable" });
});
