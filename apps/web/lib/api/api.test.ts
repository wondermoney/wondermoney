// @vitest-environment jsdom
import assert from "node:assert/strict";

import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, test, vi } from "vitest";

const auth = vi.hoisted(() => ({
  getSession: vi.fn(async () => ({ data: { session: { id: "s1" } }, error: null })),
}));

vi.mock("@/lib/auth/client", () => ({ authClient: auth }));

beforeEach(() => {
  vi.resetModules();
  auth.getSession.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function unauthorizedError(config: InternalAxiosRequestConfig): AxiosError {
  return new AxiosError(
    "Request failed with status code 401",
    "ERR_BAD_REQUEST",
    config,
    undefined,
    {
      config,
      data: { code: "unauthorized" },
      headers: {},
      status: 401,
      statusText: "Unauthorized",
    },
  );
}

test("does not revalidate session or retry GET 401s after deliberate sign-out", async () => {
  const { markSignedOut } = await import("@/lib/auth/sign-out-state");
  const { default: api } = await import("@/lib/api/api");
  markSignedOut();

  const adapter = vi.fn((config: InternalAxiosRequestConfig) =>
    Promise.reject(unauthorizedError(config)),
  );

  await assert.rejects(() => api.get("/v1/account", { adapter }));
  assert.equal(auth.getSession.mock.calls.length, 0);
  assert.equal(adapter.mock.calls.length, 1);
});

test("revalidates once and retries a GET 401 while signed in", async () => {
  const { default: api } = await import("@/lib/api/api");

  let calls = 0;
  const adapter = vi.fn((config: InternalAxiosRequestConfig) => {
    calls += 1;
    if (calls === 1) return Promise.reject(unauthorizedError(config));
    return Promise.resolve({
      config,
      data: { ok: true },
      headers: {},
      status: 200,
      statusText: "OK",
    });
  });

  const response = await api.get("/v1/account", { adapter });
  assert.deepEqual(response.data, { ok: true });
  assert.equal(auth.getSession.mock.calls.length, 1);
  assert.equal(adapter.mock.calls.length, 2);
});
