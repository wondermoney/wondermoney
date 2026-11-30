// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { hasSignedOut } from "@/lib/auth/sign-out-state";

import { useSignOut } from "./useSignOut";

const { authClient, push, signedOutWhenSigningOut } = vi.hoisted(() => {
  const signedOutWhenSigningOut: boolean[] = [];
  return {
    authClient: { signOut: vi.fn() },
    push: vi.fn(),
    signedOutWhenSigningOut,
  };
});

vi.mock("@/lib/auth/client", () => ({ authClient }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("posthog-js/react", () => ({ usePostHog: () => ({ reset: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("signing out marks the session as ended on purpose before it ends", async () => {
  authClient.signOut.mockImplementation(async () => {
    signedOutWhenSigningOut.push(hasSignedOut());
    return {};
  });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSignOut(), { wrapper });

  await result.current("/auth/login");

  // Set before the request, so a query answering 401 while it lands is already expected.
  assert.deepEqual(signedOutWhenSigningOut, [true]);
  assert.deepEqual(push.mock.calls, [["/auth/login"]]);
});
