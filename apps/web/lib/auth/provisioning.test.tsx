// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { AnalyticsIdentity } from "@/components/analytics/AnalyticsIdentity";

import { completeAuthAndRedirect } from "./complete-auth";
import { setProvisioning } from "./provisioning";

// The real components, hooks and sign-in completion, over a session and an API held by the test.
const h = vi.hoisted(() => ({
  answerCallback: undefined as undefined | (() => void),
  listeners: new Set<() => void>(),
  refuseCallback: undefined as undefined | ((error: Error) => void),
  requests: [] as string[],
  session: { data: null as null | { user: { id: string } }, isPending: false },
}));

vi.mock("@/lib/auth/client", () => ({
  authClient: {
    signOut: async () => {
      h.requests.push("sign-out");
      return {};
    },
    useSession: () =>
      useSyncExternalStore(
        (listener) => {
          h.listeners.add(listener);
          return () => h.listeners.delete(listener);
        },
        () => h.session,
      ),
  },
}));
vi.mock("@/lib/utils/env", () => ({ env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } }));
vi.mock("posthog-js", () => ({ default: { __loaded: false } }));
vi.mock("@/lib/api/api", () => ({
  default: {
    get: async (path: string) => {
      h.requests.push(`GET ${path}`);
      return { data: { available: true, distinctId: null, enabled: true, profile: { demo: false } } };
    },
    post: (path: string) => {
      h.requests.push(`POST ${path}`);
      return new Promise((resolve, reject) => {
        h.answerCallback = () => resolve({ data: { method: "email", outcome: "signup" } });
        h.refuseCallback = reject;
      });
    },
  },
}));

const CALLBACK = "POST /v1/auth/callback";
const NEEDS_HOUSEHOLD = ["GET /v1/user/me/profile", "GET /v1/user/me/service-analytics"];

let client: QueryClient;
const assign = vi.fn();

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubGlobal("location", { ...window.location, assign, origin: "https://app.example.com" });
  assign.mockClear();
  setProvisioning(false);
  h.requests = [];
  h.session = { data: null, isPending: false };
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const renderApp = () =>
  render(
    <QueryClientProvider client={client}>
      <AnalyticsIdentity />
    </QueryClientProvider>,
  );

/** better-auth's session store finds the new session shortly after the sign-up answers. */
const sessionAppears = () =>
  act(async () => {
    h.session = { data: { user: { id: "auth-a" } }, isPending: false };
    for (const listener of h.listeners) listener();
  });

test("after a sign-up, nothing that needs the household is requested before the callback answers", async () => {
  renderApp();
  const completed = completeAuthAndRedirect("en", {}, "signup_form");
  await sessionAppears();

  assert.deepEqual(h.requests, [CALLBACK]);

  await act(async () => {
    h.answerCallback?.();
    await completed;
  });

  assert.equal(assign.mock.calls.length, 1);
  await waitFor(() => assert.equal(h.requests.length, 3));
  assert.equal(h.requests[0], CALLBACK);
  assert.deepEqual(h.requests.slice(1).sort(), NEEDS_HOUSEHOLD);
});

test("a refused callback leaves no household, so nothing asks for it while the session is signed out", async () => {
  renderApp();
  const completed = completeAuthAndRedirect("en", {}, "signup_form");
  await sessionAppears();
  await act(async () => {
    h.refuseCallback?.(new Error("callback failed"));
    await completed;
  });

  assert.deepEqual(h.requests, [CALLBACK, "sign-out"]);
});

test("a page opened with a session asks at once", async () => {
  h.session = { data: { user: { id: "auth-a" } }, isPending: false };
  renderApp();

  await waitFor(() => assert.deepEqual([...h.requests].sort(), NEEDS_HOUSEHOLD));
});
