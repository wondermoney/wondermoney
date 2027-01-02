import assert from "node:assert/strict";

import { AxiosError, AxiosHeaders, type AxiosInstance } from "axios";
import { beforeEach, test, vi } from "vitest";

import AccountTransactionsPage from "./page";

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@/lib/api/api-server", () => ({
  getServerApi: () => Promise.resolve(api as unknown as AxiosInstance),
}));
vi.mock("@/lib/api/api", () => ({ default: {} }));
vi.mock("./account-transactions-client", () => ({ default: () => null }));

const params = Promise.resolve({ locale: "en", accountId: "7" });
const accountPath = "/v1/account/7";
const transactionsPath = accountPath + "/transaction";
const responses = {
  account: {
    accountKey: 7,
    currencyKey: { code: "EUR" },
    accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
  },
  transactions: [],
};

function apiError(status: number, data: unknown) {
  return new AxiosError("API request failed", undefined, undefined, undefined, {
    config: { headers: new AxiosHeaders() },
    data,
    headers: {},
    status,
    statusText: String(status),
  });
}

beforeEach(() => {
  api.get.mockReset();
  api.get.mockResolvedValue({ data: responses });
});

function failRead(path: string, error: AxiosError) {
  api.get.mockImplementation(async (requestPath: string) => {
    if (requestPath === path) throw error;
    return { data: responses };
  });
}

for (const path of [accountPath, transactionsPath]) {
  test(`an account not-found response from ${path} invokes the Next.js boundary`, async () => {
    const error = apiError(404, {
      code: "not_found",
      message: "Account not found",
    });
    failRead(path, error);

    await assert.rejects(AccountTransactionsPage({ params }), {
      message: "NEXT_HTTP_ERROR_FALLBACK;404",
    });
  });
}

for (const [label, path, status, data] of [
  ["a gateway failure", transactionsPath, 502, {}],
  ["an untyped 404", transactionsPath, 404, {}],
  ["a missing config", "/v1/configs", 404, { code: "not_found" }],
] as const) {
  test(`the transactions page preserves ${label}`, async () => {
    const error = apiError(status, data);
    failRead(path, error);

    await assert.rejects(
      AccountTransactionsPage({ params }),
      (reason) => reason === error,
    );
  });
}

test("the transactions page seeds the activity client for an available account", async () => {
  const page = await AccountTransactionsPage({ params });

  assert.equal(page.props.initialAccountData.account.accountKey, 7);
  assert.deepEqual(page.props.initialTransactionsData.transactions, []);
});
