// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { VISIT_KEY } from "@wondermoney/shared/return-visit";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { clearSignedOut, hasSignedOut } from "@/lib/auth/sign-out-state";

import { useSignOut } from "./useSignOut";

const { authClient } = vi.hoisted(() => ({
  authClient: { signOut: vi.fn() },
}));

vi.mock("@/lib/auth/client", () => ({ authClient }));
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ reset: vi.fn() }),
}));

const originalLocation = window.location;
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign, origin: "http://localhost", pathname: "/pt/accounts" },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  clearSignedOut();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
});

function renderSignOut(queryClient = new QueryClient()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="pt" messages={{}}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useSignOut(), { wrapper }).result;
}

test("signing out drops the cache and loads the destination page afresh", async () => {
  authClient.signOut.mockResolvedValue({
    data: { success: true },
    error: null,
  });
  const queryClient = new QueryClient();
  queryClient.setQueryData(["/v1/account"], { accounts: [] });

  localStorage.setItem(VISIT_KEY, "old visit");
  await renderSignOut(queryClient).current("/auth/signup");
  assert.equal(localStorage.getItem(VISIT_KEY), null);

  assert.equal(queryClient.getQueryCache().getAll().length, 0);
  assert.equal(hasSignedOut(), true);
  // A full page load, not a client navigation: Back cannot restore the signed-in page.
  assert.deepEqual(assign.mock.calls, [["http://localhost/pt/auth/signup"]]);
});

test("a failed sign-out is not marked as one, and the page still moves on", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  authClient.signOut.mockRejectedValue(new TypeError("Failed to fetch"));

  await renderSignOut().current("/auth/login");

  assert.equal(hasSignedOut(), false);
  assert.deepEqual(assign.mock.calls, [["http://localhost/pt/auth/login"]]);
});
