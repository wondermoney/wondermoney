// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, beforeEach, test, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "@/lib/analytics/consent";

import { completeAuthAndRedirect } from "./complete-auth";

const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";

const mocked = vi.hoisted(() => ({
  identified: [] as string[],
  outcome: "signup" as "login" | "signup",
}));

vi.mock("@/lib/api/api", () => ({
  default: { post: async () => ({ data: { method: "email", outcome: mocked.outcome } }) },
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: async () => undefined } }));
vi.mock("posthog-js", () => ({
  default: {
    __loaded: true,
    get_distinct_id: () => "019d5d0b-d629-73b4-a00a-901f7c2392e9",
    get_property: () => "anonymous",
    identify: (id: string) => mocked.identified.push(id),
    reset: () => undefined,
  },
}));

const assign = vi.fn();

beforeEach(() => {
  mocked.identified.length = 0;
  vi.stubGlobal("location", { ...window.location, assign, origin: "https://app.example.com" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

test("a new account is identified before the signup page navigates away, with the app's opt-in", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

  await completeAuthAndRedirect("en", { locale: "en" }, "signup_form", null, { accountId: ACCOUNT_ID });

  assert.deepEqual(mocked.identified, [ACCOUNT_ID]);
  assert.equal(assign.mock.calls.length, 1);
});

test("nobody is identified with analytics turned off, or when the API signed in an existing account", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
  await completeAuthAndRedirect("en", { locale: "en" }, "signup_form", null, { accountId: ACCOUNT_ID });

  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");
  mocked.outcome = "login";
  await completeAuthAndRedirect("en", { locale: "en" }, "signup_form", null, { accountId: ACCOUNT_ID });

  assert.deepEqual(mocked.identified, []);
});
