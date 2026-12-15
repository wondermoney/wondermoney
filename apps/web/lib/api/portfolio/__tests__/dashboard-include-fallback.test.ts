import assert from "node:assert/strict";

import { AxiosError, AxiosHeaders,type AxiosInstance } from "axios";
import { test, vi } from "vitest";

import {
  getAggregateDashboard,
  getPortfolioDashboard,
} from "../usePortfolioDashboard";

const failure = (status: number) =>
  new AxiosError("Request failed", String(status), undefined, undefined, {
    config: { headers: new AxiosHeaders() },
    data: {},
    headers: {},
    status,
    statusText: "",
  });

/** An API that refuses any include asking for completeness, as servers before it did. */
function olderServer() {
  const get = vi.fn(
    async (_path: string, config: { params: { include: string } }) => {
      if (config.params.include.split(",").includes("completeness"))
        throw failure(400);
      return { data: { summary: { totalValue: 10 } } };
    },
  );
  return { apiClient: { get } as unknown as AxiosInstance, get };
}

test("an older server that refuses completeness still gives both dashboards, asked again without it", async () => {
  const { apiClient, get } = olderServer();

  const aggregate = await getAggregateDashboard("YTD", apiClient);
  const single = await getPortfolioDashboard(3, "1M", apiClient);

  assert.equal(aggregate.summary.totalValue, 10);
  assert.equal(single.summary.totalValue, 10);
  assert.deepEqual(
    get.mock.calls.map(([, config]) => config.params.include),
    [
      "feeConversion,periodReturns,completeness",
      "feeConversion,periodReturns",
      "feeConversion,periodReturns,completeness",
      "feeConversion,periodReturns",
    ],
  );
});

test("any other failure is not retried", async () => {
  const get = vi.fn(async () => {
    throw failure(500);
  });

  await assert.rejects(
    getAggregateDashboard("YTD", { get } as unknown as AxiosInstance),
  );
  assert.equal(get.mock.calls.length, 1);
});
