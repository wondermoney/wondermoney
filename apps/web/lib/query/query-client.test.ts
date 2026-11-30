// @vitest-environment jsdom
import assert from "node:assert/strict";

import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, test, vi } from "vitest";

const sentry = vi.hoisted(() => ({ captureClientException: vi.fn() }));
const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => ({})) }));

vi.mock("@/lib/utils/sentry-enabled", () => ({ SENTRY_CLIENT_ENABLED: true }));
vi.mock("@/lib/utils/sentry-client", () => sentry);
vi.mock("@/lib/auth/client", () => ({ authClient: auth }));
vi.mock("@/lib/auth/clear-client-auth", () => ({
  clearBetterAuthCookies: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: { reset: vi.fn() } }));

const originalLocation = window.location;
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // Each test starts from a fresh page: the query client and the sign-out mark are module state.
  vi.resetModules();
  assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign, origin: "http://localhost", pathname: "/en/accounts" },
  });
});

afterEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
  sentry.captureClientException.mockClear();
  auth.signOut.mockClear();
});

function unauthorized(url: string): AxiosError {
  const config = {
    headers: {},
    method: "get",
    url,
  } as InternalAxiosRequestConfig;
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

async function failTwiceWith401() {
  const { getQueryClient } = await import("@/lib/query/query-client");
  const queryClient = getQueryClient();
  for (const url of ["/v1/account", "/v1/user/me/preferences"]) {
    await queryClient
      .fetchQuery({
        queryKey: [url],
        queryFn: () => Promise.reject(unauthorized(url)),
        retry: false,
      })
      .catch(() => undefined);
  }
}

test("a session that stops answering mid-use is logged out and reported", async () => {
  await failTwiceWith401();

  await vi.waitFor(() =>
    assert.equal(sentry.captureClientException.mock.calls.length, 1),
  );
  const [, context] = sentry.captureClientException.mock.calls[0] as [
    unknown,
    { tags: Record<string, string> },
  ];
  assert.deepEqual(context.tags, {
    type: "forced_logout",
    reason: "consecutive_401_errors",
  });
  assert.deepEqual(assign.mock.calls, [["/en/auth/login"]]);
});

test("the 401s that follow the person's own sign-out are expected: no forced logout, no report", async () => {
  const { markSignedOut } = await import("@/lib/auth/sign-out-state");
  markSignedOut();

  await failTwiceWith401();
  // The report is sent through a dynamic import; give it the chance to land.
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(sentry.captureClientException.mock.calls.length, 0);
  assert.equal(assign.mock.calls.length, 0);
  assert.equal(auth.signOut.mock.calls.length, 0);
});
