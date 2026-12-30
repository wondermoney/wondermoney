// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, beforeEach, test, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "@/lib/analytics/consent";
import { consumeSignupGoal } from "@/lib/onboarding/signup-goal";

import { completeAuthAndRedirect } from "./complete-auth";

const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";

const mocked = vi.hoisted(() => ({
  identified: [] as string[],
  joinScope: undefined as string | undefined,
  outcome: "signup" as "login" | "signup",
  postError: null as unknown,
  requestBody: undefined as unknown,
  signOutError: null as unknown,
}));

vi.mock("@/lib/api/api", () => ({
  default: {
    post: async (_path: string, body: unknown) => {
      mocked.requestBody = body;
      if (mocked.postError) throw mocked.postError;
      return { data: { joinScope: mocked.joinScope, method: "email", outcome: mocked.outcome } };
    },
  },
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: {
    signOut: async () => {
      if (mocked.signOutError) throw mocked.signOutError;
      return undefined;
    },
  },
}));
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
  mocked.joinScope = undefined;
  mocked.outcome = "signup";
  mocked.postError = null;
  mocked.signOutError = null;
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

test("preserves the original provisioning error when best-effort sign-out rollback also throws", async () => {
  const provisioningError = new Error("callback failed");
  mocked.postError = provisioningError;
  mocked.signOutError = new Error("network down");

  const result = await completeAuthAndRedirect("en", { locale: "en" }, "login_form");

  assert.deepEqual(result, { error: provisioningError, ok: false });
});


test("a link from an email keeps its campaign and its own query through sign-in", async () => {
  mocked.postError = undefined;
  mocked.outcome = "login";
  const page = "/en?start=import&utm_source=wondermoney&utm_medium=email&utm_campaign=activation_first_account";

  await completeAuthAndRedirect("en", {}, "login_form", page);

  assert.equal(assign.mock.calls.at(-1)?.[0], `${window.location.origin}${page}`);
});

test("an older account that needs email verification sees the next step and keeps its destination", async () => {
  mocked.postError = { response: { data: { code: "account_reconnect_email_unverified" }, status: 400 } };

  await completeAuthAndRedirect("en", {}, "auth_complete", "/en/settings?tab=connections");

  assert.deepEqual(mocked.requestBody, { locale: "en", next: "/en/settings?tab=connections" });
  const target = new URL(assign.mock.calls.at(-1)?.[0], window.location.origin);
  assert.equal(target.pathname, "/en/auth/check-email");
  assert.equal(target.searchParams.get("next"), "/en/settings?tab=connections");
  assert.equal(target.searchParams.has("email"), false);
});

test("only an invitation that actually joined during signup opens guidance", async () => {
  const invite = { inviteToken: "synthetic" };
  mocked.outcome = "login";
  await completeAuthAndRedirect("en", invite, "login_form");
  assert.equal(new URL(assign.mock.calls.at(-1)?.[0]).pathname, "/en");
  mocked.outcome = "signup";
  mocked.joinScope = "b".repeat(64);
  await completeAuthAndRedirect("en", invite, "signup_form");
  const url = new URL(assign.mock.calls.at(-1)?.[0]);
  assert.equal(url.pathname, "/en/join");
  assert.equal(url.searchParams.get("joined"), "1");
  assert.equal(url.searchParams.get("signup_completed"), "1");
  assert.ok(!url.href.includes("synthetic") && !url.href.includes(mocked.joinScope));
});

test("only a newly provisioned email account receives the selected signup goal", async () => {
  const signup = () => completeAuthAndRedirect("en", {}, "signup_form", null, {
    accountId: ACCOUNT_ID,
    signupGoal: "budget",
  });
  await signup();
  assert.equal(new URL(assign.mock.calls.at(-1)?.[0], window.location.origin).pathname, "/en/onboarding/account");
  assert.equal(consumeSignupGoal(ACCOUNT_ID), "budget");
  assert.deepEqual(mocked.requestBody, {locale:"en"});
  mocked.outcome = "login";
  await signup();
  assert.equal(consumeSignupGoal(ACCOUNT_ID), null);
});
