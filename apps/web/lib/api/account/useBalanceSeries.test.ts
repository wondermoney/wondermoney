// @vitest-environment jsdom
import assert from "node:assert/strict";

import type { AxiosInstance } from "axios";
import { test } from "vitest";

import { getBalanceSeries } from "./useBalanceSeries";

function recordingClient() {
  const calls: { url: string; params: Record<string, unknown> }[] = [];
  const client = {
    get: async (url: string, config: { params: Record<string, unknown> }) => {
      calls.push({ url, params: config.params });
      return { data: { currencyCode: "EUR", points: [] } };
    },
  } as unknown as AxiosInstance;
  return { calls, client };
}

test("the overview's chart asks for the household's period in one request, with the viewer's calendar", async () => {
  const { calls, client } = recordingClient();

  await getBalanceSeries(
    {
      fromDate: new Date(2026, 0, 1, 15, 30),
      toDate: new Date(2026, 11, 14, 9, 0),
    },
    client,
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "/v1/account/balance-series");
  // Whole days: the first instant of the first and the last instant of the last.
  assert.equal(calls[0]?.params.fromDate, new Date(2026, 0, 1).toISOString());
  assert.equal(
    calls[0]?.params.toDate,
    new Date(2026, 11, 14, 23, 59, 59, 999).toISOString(),
  );
  assert.equal(
    calls[0]?.params.timezone,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
});

test("All time sends no dates, and still the viewer's time zone", async () => {
  const { calls, client } = recordingClient();

  await getBalanceSeries({}, client);

  assert.deepEqual(Object.keys(calls[0]?.params ?? {}), ["timezone"]);
});

test("one account's chart asks for that account's line", async () => {
  const { calls, client } = recordingClient();

  await getBalanceSeries(
    { accountId: 7, fromDate: new Date(2026, 8, 1) },
    client,
  );

  assert.equal(calls[0]?.url, "/v1/account/7/balance-series");
});
