// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import FirstRunOnboardingRedirectGate from "./FirstRunOnboardingRedirectGate";

const h = vi.hoisted(() => ({ pathname: "/", replace: vi.fn(), resolved: true }));

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ replace: h.replace }),
}));
// No accounts yet and the first run not done, as after signing up and leaving.
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => ({ id: "new-user" }) }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] }, isFetched: true }),
}));
vi.mock("@/lib/api/user/useCompleteVersionedOnboarding", () => ({
  useOnboardingBootstrap: () => ({
    data: h.resolved ? { onboarding: { completed: false } } : undefined,
    isSuccess: h.resolved,
  }),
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

/** Home, whose card takes the parameter out of the address as soon as it has opened what it names. */
function Home() {
  useEffect(() => window.history.replaceState(null, "", window.location.pathname), []);
  return <p>home</p>;
}
const gate = () => (
  <FirstRunOnboardingRedirectGate>
    <Home />
  </FirstRunOnboardingRedirectGate>
);

beforeEach(() => {
  Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage() });
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: memoryStorage() });
});
afterEach(() => {
  cleanup();
  h.replace.mockClear();
  h.pathname = "/";
  h.resolved = true;
  window.history.replaceState(null, "", "/");
});

test.each(["start=import", "start=manual", "start=connect", "bankKeyStep=activate"])(
  "a link that opens %s is not lost to the first run",
  (query) => {
    window.history.replaceState(null, "", `/en?${query}&utm_source=wondermoney`);
    render(gate());
    assert.equal(window.location.search, "");
    assert.equal(h.replace.mock.calls.length, 0);
  },
);

test("the page stays when the server answers after the link opened, and the first run starts on the next page", () => {
  h.resolved = false;
  window.history.replaceState(null, "", "/en?start=import");
  const view = render(gate());
  h.resolved = true;
  view.rerender(gate());
  assert.equal(h.replace.mock.calls.length, 0);

  h.pathname = "/budgets";
  view.rerender(gate());
  assert.equal(h.replace.mock.calls.length, 1);
});

test("home without such a link still starts with the first run", () => {
  window.history.replaceState(null, "", "/en?utm_source=wondermoney");
  render(gate());
  assert.equal(h.replace.mock.calls.length, 1);
});
