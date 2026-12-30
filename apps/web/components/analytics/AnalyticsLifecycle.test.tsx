// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import EmailLinkVisit from "@/app/EmailLinkVisit";
import { setAnalyticsConsent } from "@/lib/analytics/consent";
import { identifyNewAccount } from "@/lib/analytics/identify-new-account";
import {
  captureSignupFunnelEvent,
  SIGNUP_FUNNEL_EVENTS,
} from "@/lib/analytics/signup";
import { track } from "@/lib/analytics/track";
import type { ServiceAnalytics } from "@/lib/api/service-analytics/useServiceAnalytics";

import { AnalyticsIdentity } from "./AnalyticsIdentity";
import { AnalyticsInit } from "./AnalyticsInit";

const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";
const OTHER_ID = "a429ca40-d20c-4c37-bfbd-f1dbaeced27a";
const h = vi.hoisted(() => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } as {
    NEXT_PUBLIC_POSTHOG_KEY?: string;
  },
  user: { id: "auth-a" } as null | { id: string },
  pending: false,
  demo: false,
  check: undefined as
    | undefined
    | ((value: {
        data: ServiceAnalytics & { welcomeCampaign: string };
      }) => void),
  failCheck: undefined as undefined | ((error: Error) => void),
  answer: undefined as
    undefined | ((value: { data: ServiceAnalytics }) => void),
  reject: undefined as undefined | ((error: Error) => void),
  captured: [] as { event: string; id: string; properties: unknown }[],
  aliases: [] as { from: string; to: string }[],
  posthog: {
    __loaded: false,
    id: "anonymous-signup",
    identified: false,
    optedOut: false,
    init: vi.fn(() => {
      h.posthog.__loaded = true;
    }),
    stopSessionRecording: vi.fn(),
    opt_in_capturing: () => {
      h.posthog.optedOut = false;
    },
    opt_out_capturing: () => {
      h.posthog.optedOut = true;
    },
    get_distinct_id: () => h.posthog.id,
    get_property: () => (h.posthog.identified ? "identified" : "anonymous"),
    identify: (id: string) => {
      h.aliases.push({ from: h.posthog.id, to: id });
      h.posthog.id = id;
      h.posthog.identified = true;
    },
    reset: () => {
      h.posthog.id = "fresh-anonymous";
      h.posthog.identified = false;
    },
    capture: (event: string, properties: unknown) => {
      if (h.posthog.__loaded && !h.posthog.optedOut)
        h.captured.push({ event, id: h.posthog.id, properties });
    },
  },
}));

vi.mock("posthog-js", () => ({ default: h.posthog }));
vi.mock("@/lib/utils/env", () => ({ env: h.env }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => h.user,
  useSessionStatus: () =>
    h.user ? "signed-in" : h.pending ? "pending" : "signed-out",
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  useProfileField: () => ({ data: h.demo }),
}));
vi.mock("@/lib/api/api", () => ({
  default: {
    get: (path: string) =>
      new Promise<{ data: ServiceAnalytics }>((resolve, reject) => {
        if (path.endsWith("?include=welcome")) {
          h.check = resolve;
          h.failCheck = reject;
          return;
        }
        h.answer = resolve;
        h.reject = reject;
      }),
  },
}));

let client: QueryClient;
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  window.localStorage.clear();
  h.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
  h.user = { id: "auth-a" };
  h.pending = false;
  h.demo = false;
  h.check = undefined;
  h.failCheck = undefined;
  h.answer = undefined;
  window.history.replaceState(null, "", "/");
  h.reject = undefined;
  h.captured = [];
  h.aliases = [];
  h.posthog.__loaded = false;
  h.posthog.id = "anonymous-signup";
  h.posthog.identified = false;
  h.posthog.optedOut = false;
  h.posthog.init.mockClear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function Onboarding({ completed = false }: { completed?: boolean }) {
  useEffect(() => {
    track(completed ? "onboarding_completed" : "onboarding_started");
  }, [completed]);
  return null;
}

function SignupEntry() {
  useEffect(() => {
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started);
  }, []);
  return null;
}

function App({
  completed = false,
  signup = false,
}: {
  completed?: boolean;
  signup?: boolean;
}) {
  return (
    <QueryClientProvider client={client}>
      <AnalyticsInit />
      <AnalyticsIdentity />
      <EmailLinkVisit />
      {signup ? <SignupEntry /> : <Onboarding completed={completed} />}
    </QueryClientProvider>
  );
}

async function accountAnswers(
  enabled = true,
  distinctId: null | string = ACCOUNT_ID,
) {
  await waitFor(() => assert.ok(h.answer));
  await act(async () =>
    h.answer?.({
      data: {
        available: true,
        enabled,
        distinctId,
        crashReportsEnabled: true,
      },
    }),
  );
}

test("a fresh signed-in browser waits for account consent, then identifies and delivers early onboarding under the signup id", async () => {
  const view = render(<App />);
  assert.equal(h.posthog.__loaded, false);
  assert.deepEqual(h.captured, []);
  await accountAnswers();
  await waitFor(() => assert.equal(h.posthog.get_distinct_id(), ACCOUNT_ID));
  view.rerender(<App completed />);
  assert.deepEqual(
    h.captured.map(({ event, id }) => ({ event, id })),
    [
      { event: "onboarding_started", id: ACCOUNT_ID },
      { event: "onboarding_completed", id: ACCOUNT_ID },
    ],
  );
});

test("stored browser consent still waits for the account identity before sending onboarding", async () => {
  window.localStorage.setItem("wondermoney:analytics-consent:v1", "on");
  render(<App />);
  assert.equal(h.posthog.__loaded, true);
  assert.deepEqual(h.captured, []);
  await accountAnswers();
  await waitFor(() =>
    assert.deepEqual(
      h.captured.map(({ event, id }) => ({ event, id })),
      [{ event: "onboarding_started", id: ACCOUNT_ID }],
    ),
  );
});

test("Strict Mode's mount cleanup keeps the live onboarding visit identified once ready", async () => {
  const view = render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await accountAnswers();
  await waitFor(() => assert.equal(h.posthog.id, ACCOUNT_ID));
  view.rerender(
    <StrictMode>
      <App completed />
    </StrictMode>,
  );
  assert.deepEqual(
    h.captured.map(({ event, id }) => ({ event, id })),
    [
      { event: "onboarding_started", id: ACCOUNT_ID },
      { event: "onboarding_completed", id: ACCOUNT_ID },
    ],
  );
});

test("an account objection discards early onboarding and later completion", async () => {
  const view = render(<App />);
  await accountAnswers(false, null);
  view.rerender(<App completed />);
  assert.equal(h.posthog.__loaded, false);
  assert.deepEqual(h.captured, []);
  assert.deepEqual(h.aliases, []);
});

test("a browser refusal suppresses onboarding even when its account permits analytics", async () => {
  window.localStorage.setItem("wondermoney:analytics-consent:v1", "denied");
  const view = render(<App />);
  await accountAnswers();
  view.rerender(<App completed />);
  assert.equal(h.posthog.__loaded, false);
  assert.deepEqual(h.captured, []);
});

test("self-hosting without a tracker key never buffers events for a later opt-in", async () => {
  delete h.env.NEXT_PUBLIC_POSTHOG_KEY;
  render(<App />);
  assert.equal(h.posthog.init.mock.calls.length, 0);
  assert.deepEqual(h.captured, []);
});

test("signup analytics wait for the session check and then send as the anonymous visitor", async () => {
  h.user = null;
  h.pending = true;
  const view = render(<App signup />);
  captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitFailed, {
    failure_category: "recaptcha",
  });
  assert.deepEqual(h.captured, []);

  h.pending = false;
  view.rerender(<App signup />);

  await waitFor(() =>
    assert.deepEqual(h.captured, [
      { event: "signup_started", id: "anonymous-signup", properties: {} },
      {
        event: "signup_failed",
        id: "anonymous-signup",
        properties: { reason: "recaptcha" },
      },
    ]),
  );
});

test("signup analytics waiting on the session check are discarded when an account is found", async () => {
  h.user = null;
  h.pending = true;
  const view = render(<App signup />);

  h.user = { id: "auth-a" };
  h.pending = false;
  view.rerender(<App signup />);
  await accountAnswers();

  await waitFor(() => assert.equal(h.posthog.get_distinct_id(), ACCOUNT_ID));
  assert.deepEqual(h.captured, []);
});

test("a first signup keeps the anonymous signup attribution", async () => {
  h.user = null;
  const view = render(<App />);
  await waitFor(() => assert.equal(h.posthog.__loaded, true));
  track("signup_started");
  identifyNewAccount(ACCOUNT_ID);
  assert.deepEqual(h.aliases, [{ from: "anonymous-signup", to: ACCOUNT_ID }]);
  h.user = { id: "auth-a" };
  view.rerender(<App completed />);
  await accountAnswers();
  await waitFor(() =>
    assert.ok(
      h.captured.some(
        ({ event, id }) =>
          event === "onboarding_completed" && id === ACCOUNT_ID,
      ),
    ),
  );
});

test("switching accounts waits for the new answer and never aliases the old account", async () => {
  const view = render(<App />);
  await accountAnswers();
  await waitFor(() => assert.equal(h.posthog.id, ACCOUNT_ID));
  h.answer = undefined;
  h.user = { id: "auth-b" };
  view.rerender(<App completed />);
  assert.ok(
    !h.captured.some(
      ({ event, id }) => event === "onboarding_completed" && id === ACCOUNT_ID,
    ),
  );
  await accountAnswers(true, OTHER_ID);
  await waitFor(() => assert.equal(h.posthog.id, OTHER_ID));
  assert.ok(
    !h.aliases.some(({ from, to }) => from === ACCOUNT_ID && to === OTHER_ID),
  );
});

test("revoking consent drops waiting events rather than replaying them after opt-in", async () => {
  const view = render(<App />);
  act(() => setAnalyticsConsent("denied"));
  await accountAnswers(false, null);
  view.rerender(<App completed />);
  act(() => setAnalyticsConsent("granted"));
  assert.deepEqual(h.captured, []);
});

test("demo keeps browser consent and stays anonymous even if the shared account's switch is off", async () => {
  h.demo = true;
  const view = render(<App />);
  await accountAnswers(false, null);
  view.rerender(<App completed />);
  await waitFor(() =>
    assert.ok(h.captured.some(({ event }) => event === "onboarding_completed")),
  );
  assert.ok(h.captured.every(({ id }) => id === "anonymous-signup"));
  assert.deepEqual(h.aliases, []);
});

test("a delayed answer from a previous account cannot release its events under the new account", async () => {
  const view = render(<App />);
  await waitFor(() => assert.ok(h.answer));
  const oldAnswer = h.answer;
  h.answer = undefined;
  h.user = { id: "auth-b" };
  view.rerender(<App completed />);
  await waitFor(() => assert.ok(h.answer));
  await act(async () =>
    oldAnswer?.({
      data: { available: true, enabled: true, distinctId: ACCOUNT_ID },
    }),
  );
  assert.deepEqual(h.captured, []);
  await accountAnswers(true, OTHER_ID);
  await waitFor(() => assert.equal(h.posthog.id, OTHER_ID));
  assert.deepEqual(
    h.captured.map(({ event, id }) => ({ event, id })),
    [{ event: "onboarding_completed", id: OTHER_ID }],
  );
});

test("a failed account request never releases early onboarding", async () => {
  const view = render(<App />);
  await waitFor(() => assert.ok(h.answer));
  await act(async () => h.reject?.(new Error("Offline")));
  await waitFor(() =>
    assert.equal(
      client.getQueryState(["user", "me", "service-analytics", "auth-a"])
        ?.status,
      "error",
    ),
  );
  view.rerender(<App completed />);
  assert.equal(h.posthog.__loaded, false);
  assert.deepEqual(h.captured, []);
});

const setup =
  "/en/accounts?utm_source=wondermoney&utm_medium=email&utm_campaign=welcome_setup";
const home =
  "/fr?utm_source=wondermoney&utm_medium=email&utm_campaign=welcome_home";
const openLink = (path: string) => window.history.replaceState(null, "", path);
const visits = () =>
  h.captured.filter(({ event }) => event === "email_link_opened");

test.each([
  [setup, "welcome_setup"],
  [home, "welcome_home"],
])(
  "a signed-in welcome waits for both permission and the matching accepted action on %s",
  async (path, campaign) => {
    openLink(path);
    h.user = { id: ACCOUNT_ID };
    const view = render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    assert.equal(Boolean(h.check), false);
    await accountAnswers();
    await waitFor(() => assert.ok(h.check));
    assert.deepEqual(visits(), []);
    await act(() =>
      h.check?.({
        data: {
          distinctId: ACCOUNT_ID,
          enabled: true,
          available: true,
          welcomeCampaign: campaign,
        },
      }),
    );
    view.rerender(<App completed />);
    assert.deepEqual(visits(), [
      { event: "email_link_opened", id: ACCOUNT_ID, properties: { campaign } },
    ]);
    assert.equal(window.location.search, "");
  },
);

test.each([
  setup.replace("/accounts", "/settings"),
  home.replace("/fr?", "/fr/accounts?"),
  setup.replace("utm_source=wondermoney", "utm_source=other"),
  setup + "&utm_campaign=welcome_setup",
  setup + "&token=private",
  setup + "#other",
  "/en/auth/login?next=" + encodeURIComponent(setup),
  "/en/accounts?campaign=welcome_setup",
  "/en/auth/reset?utm_source=wondermoney&utm_medium=email&utm_campaign=welcome_home",
])(
  "an unrelated or ambiguous address cannot claim a welcome visit for %s",
  async (path) => {
    openLink(path);
    h.user = { id: ACCOUNT_ID };
    render(<App />);
    await accountAnswers();
    await waitFor(() => assert.equal(h.posthog.id, ACCOUNT_ID));
    assert.equal(h.check, undefined);
    assert.deepEqual(visits(), []);
  },
);

test.each([
  "objection",
  "browser",
  "anonymous",
  "demo",
  "disabled",
  "switch",
  "mismatch",
  "wrong action",
  "expired",
  "revoked",
  "failed",
])("drops a welcome visit on %s", async (reason) => {
  openLink(setup);
  h.user = { id: ACCOUNT_ID };
  if (reason === "browser") setAnalyticsConsent("denied");
  if (reason === "disabled") delete h.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (reason === "demo") h.demo = true;
  if (reason === "anonymous") h.user = null;
  const view = render(<App />);
  if (h.user && reason !== "disabled")
    await accountAnswers(reason !== "objection", h.demo ? null : ACCOUNT_ID);
  if (
    [
      "switch",
      "mismatch",
      "wrong action",
      "expired",
      "revoked",
      "failed",
    ].includes(reason)
  ) {
    await waitFor(() => assert.ok(h.check));
    if (reason === "switch") {
      h.user = { id: OTHER_ID };
      view.rerender(<App />);
    }
    if (reason === "expired")
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    if (reason === "revoked") act(() => setAnalyticsConsent("denied"));
    await act(async () => {
      if (reason === "failed") h.failCheck?.(new Error("offline"));
      else
        h.check?.({
          data: {
            available: true,
            enabled: true,
            distinctId: reason === "mismatch" ? OTHER_ID : ACCOUNT_ID,
            welcomeCampaign:
              reason === "wrong action" ? "welcome_home" : "welcome_setup",
          },
        });
    });
  } else assert.equal(h.check, undefined);
  assert.deepEqual(visits(), []);
});
