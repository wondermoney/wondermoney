// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import FirstRunOnboardingRedirectGate from "./FirstRunOnboardingRedirectGate";

const h = vi.hoisted(() => ({ pathname: "/", replace: vi.fn() }));
vi.mock("@/lib/api/user-preferences/useUserPreferences", () => ({default:()=>({data:{}})}));

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ replace: h.replace }),
}));
// A brand-new account: no accounts yet and the first run not done.
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => ({ id: "new-user" }) }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] }, isFetched: true }),
}));
vi.mock("@/lib/api/user/useCompleteVersionedOnboarding", () => ({
  useOnboardingBootstrap: () => ({ data: { onboarding: { completed: false } }, isSuccess: true }),
}));

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage() });
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: memoryStorage() });
});
afterEach(() => {
  cleanup();
  h.replace.mockClear();
});

function renderGateAt(pathname: string) {
  h.pathname = pathname;
  render(
    <FirstRunOnboardingRedirectGate>
      <p>page</p>
    </FirstRunOnboardingRedirectGate>,
  );
}

test("a new account that signed up from a calculator stays on the handoff's review screen", () => {
  renderGateAt("/budgets/from-calculator");
  assert.equal(h.replace.mock.calls.length, 0);

  cleanup();
  renderGateAt("/goals/from-calculator");
  assert.equal(h.replace.mock.calls.length, 0);
});

test("elsewhere a new account still starts with the first run", () => {
  renderGateAt("/budgets");
  assert.equal(h.replace.mock.calls.length, 1);
});
