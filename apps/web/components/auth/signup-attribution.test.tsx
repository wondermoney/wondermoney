// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "@/lib/analytics/consent";
import { track } from "@/lib/analytics/track";
import { instanceFeatures, queryClientWithInstance } from "@/lib/api/instance/instance-fixture";

import enMessages from "../../messages/en/common.json";
import SignupForm from "./SignupForm";

// A visitor who followed a signup link from a wonder.money tool page, having come to the
// website from ChatGPT: the website put the page, the class and its PostHog id for the visitor
// on the link (`apps/landing/src/lib/landingSource.ts`).
const mocked = vi.hoisted(() => ({
  completeAuthAndRedirect: vi.fn(async (..._args: unknown[]) => ({ ok: true as const })),
  search: "landing_source=toolMortgage&referrer_class=ai_assistant&landing_visitor=019d5d0b-d629-73b4-a00a-901f7c2392e9",
  signUpEmail: vi.fn(async (..._args: unknown[]) => ({ data: { user: { id: "user-1" } }, error: null })),
  social: vi.fn(),
}));

// The signup page's own anonymous PostHog id: the one its `signup_started` was captured under,
// since the app keeps no PostHog identity across page loads.
const SIGNUP_PAGE_ID = "019d5d0c-1a2b-7c3d-8e4f-5a6b7c8d9e0f";

vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "en" }),
  useSearchParams: () => new URLSearchParams(mocked.search),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: { signIn: { social: mocked.social }, signUp: { email: mocked.signUpEmail } },
}));
vi.mock("@/lib/auth/complete-auth", () => ({ completeAuthAndRedirect: mocked.completeAuthAndRedirect }));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { __loaded: true, get_distinct_id: () => SIGNUP_PAGE_ID } }));
vi.mock("posthog-js/react", () => ({ usePostHog: () => ({ capture: () => {} }) }));
vi.mock("react-google-recaptcha-v3", () => ({ useGoogleReCaptcha: () => ({ executeRecaptcha: undefined }) }));

const tracked = vi.mocked(track);
const initialSearch = mocked.search;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_ENABLE_ANALYTICS", "1");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  mocked.search = initialSearch;
  mocked.social.mockReset();
  mocked.completeAuthAndRedirect.mockClear();
  mocked.signUpEmail.mockClear();
  tracked.mockReset();
});

/** The PostHog events the page sent, by name, with their properties. */
const trackedEvents = () => tracked.mock.calls.map(([event, properties]) => [event, properties]);

function renderSignup(features = instanceFeatures({ googleSignIn: true })) {
  render(
    <QueryClientProvider client={queryClientWithInstance(features)}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <SignupForm />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

async function signUpWithGoogle(): Promise<URL> {
  mocked.social.mockResolvedValue({ error: null });
  renderSignup();
  fireEvent.click(screen.getByRole("button", { name: enMessages.google }));
  await waitFor(() => assert.equal(mocked.social.mock.calls.length, 1));
  const [{ callbackURL }] = mocked.social.mock.calls[0] as [{ callbackURL: string }];
  return new URL(callbackURL);
}

async function signUpWithSso(): Promise<URL> {
  mocked.social.mockResolvedValue({ error: null });
  renderSignup(instanceFeatures({ oidc: { name: "Home SSO" } }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Home SSO" }));
  await waitFor(() => assert.equal(mocked.social.mock.calls.length, 1));
  const [{ callbackURL }] = mocked.social.mock.calls[0] as [{ callbackURL: string }];
  return new URL(callbackURL);
}

/** The `POST /v1/auth/callback` body an email signup sends. */
async function signUpWithEmail(): Promise<Record<string, unknown>> {
  const user = userEvent.setup();
  renderSignup();
  await user.type(screen.getByLabelText(/email/i), "new@example.com");
  await user.type(screen.getByLabelText(/password/i, { selector: "input" }), "StrongPass123!");
  await user.click(screen.getByRole("button", { name: /join now/i }));
  await waitFor(() => assert.equal(mocked.completeAuthAndRedirect.mock.calls.length, 1));
  return mocked.completeAuthAndRedirect.mock.calls[0]?.[1] as Record<string, unknown>;
}

test("a demo signup carries only a boolean marker into email and provider signups", async () => {
  mocked.search = "from_demo=1";
  const google = await signUpWithGoogle();
  assert.equal(google.searchParams.get("from_demo"), "1");
  assert.deepEqual(trackedEvents()[0], ["signup_started", { from_demo: true }]);
  cleanup();
  assert.equal((await signUpWithEmail()).fromDemo, true);
});

test("a demo signup omits attribution when usage analytics are off", async () => {
  mocked.search = "from_demo=1";
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
  const google = await signUpWithGoogle();
  assert.equal(google.searchParams.has("from_demo"), false);
  cleanup();
  assert.equal((await signUpWithEmail()).fromDemo, undefined);
  assert.deepEqual(trackedEvents(), []);
});

test("a Google signup carries the landing source and referrer class with the app's analytics consent", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

  const callbackURL = await signUpWithGoogle();

  assert.equal(callbackURL.pathname, "/en/auth/complete");
  assert.equal(callbackURL.searchParams.get("landing_source"), "toolMortgage");
  assert.equal(callbackURL.searchParams.get("referrer_class"), "ai_assistant");
  assert.equal(callbackURL.searchParams.get("landing_visitor"), "019d5d0b-d629-73b4-a00a-901f7c2392e9");
});

test("a Google signup carries neither with the app's analytics turned off", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
  const callbackURL = await signUpWithGoogle();

  assert.equal(callbackURL.searchParams.has("landing_source"), false);
  assert.equal(callbackURL.searchParams.has("referrer_class"), false);
  assert.equal(callbackURL.searchParams.has("landing_visitor"), false);
});

test("the website visitor id leaves the address bar as the page opens, and still rides the signup", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");
  window.history.replaceState(null, "", `/en/auth/signup?${mocked.search}`);

  const callbackURL = await signUpWithGoogle();

  const address = new URL(window.location.href);
  assert.equal(address.searchParams.has("landing_visitor"), false);
  assert.equal(address.searchParams.get("landing_source"), "toolMortgage");
  assert.equal(callbackURL.searchParams.get("landing_visitor"), "019d5d0b-d629-73b4-a00a-901f7c2392e9");
});

test("taking the visitor id out keeps the state Next's Back button needs", () => {
  // The form's first effect runs before Next patches `replaceState` to keep its own state.
  const routerState = { __NA: true, tree: "signup" };
  window.history.replaceState(routerState, "", `/en/auth/signup?${mocked.search}`);

  renderSignup();

  assert.equal(new URL(window.location.href).searchParams.has("landing_visitor"), false);
  assert.deepEqual(window.history.state, routerState);
});

test("a Google signup carries the signup page's PostHog id, so its signup_started joins the account", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

  const callbackURL = await signUpWithGoogle();

  assert.equal(callbackURL.searchParams.get("signup_visitor"), SIGNUP_PAGE_ID);
  assert.deepEqual(trackedEvents(), [
    ["signup_started", undefined],
    ["signup_submitted", { method: "google" }],
  ]);
});

test("a single sign-on signup carries the signup page's PostHog id and the website's attribution", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

  const callbackURL = await signUpWithSso();

  assert.equal(callbackURL.pathname, "/en/auth/complete");
  assert.equal(callbackURL.searchParams.get("signup_visitor"), SIGNUP_PAGE_ID);
  assert.equal(callbackURL.searchParams.get("landing_visitor"), "019d5d0b-d629-73b4-a00a-901f7c2392e9");
  assert.equal(callbackURL.searchParams.get("landing_source"), "toolMortgage");
  assert.deepEqual(trackedEvents().at(-1), ["signup_submitted", { method: "oidc" }]);
});

test("an email signup sends the signup page's PostHog id beside the website visitor's", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

  const body = await signUpWithEmail();

  assert.equal(body.signupVisitorId, SIGNUP_PAGE_ID);
  assert.equal(body.landingVisitorId, "019d5d0b-d629-73b4-a00a-901f7c2392e9");
  assert.deepEqual(trackedEvents().at(-1), ["signup_submitted", { method: "email" }]);
});

test("with the app's analytics turned off, no signup carries the page's id and no step is sent", async () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");

  const google = await signUpWithGoogle();
  cleanup();
  const sso = await (async () => {
    mocked.social.mockReset();
    return signUpWithSso();
  })();
  cleanup();
  const body = await signUpWithEmail();

  assert.equal(google.searchParams.has("signup_visitor"), false);
  assert.equal(sso.searchParams.has("signup_visitor"), false);
  assert.equal(sso.searchParams.has("landing_visitor"), false);
  assert.equal(body.signupVisitorId, undefined);
  assert.deepEqual(trackedEvents(), []);
});
