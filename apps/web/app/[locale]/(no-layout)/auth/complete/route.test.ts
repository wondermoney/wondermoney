import assert from "node:assert/strict";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, test, vi } from "vitest";

const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn() }));

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@/lib/api/api", () => ({
  default: { post: apiPost },
  getApiUrl: () => "http://api.test",
}));

const { GET } = await import("./route");

const APP_ORIGIN = "http://localhost:3000";

function stubSession(hasFullSession: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      hasFullSession
        ? Response.json({ session: { id: "s" }, user: { id: "u" } })
        : Response.json(null),
    ),
  );
}

async function completeWith(query: string): Promise<URL> {
  const response = await GET(
    new NextRequest(`${APP_ORIGIN}/en/auth/complete${query}`),
  );
  const location = response.headers.get("location");
  assert.ok(location, "expected a redirect");
  return new URL(location);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", APP_ORIGIN);
  apiPost.mockResolvedValue({ data: { outcome: "login", method: "google" } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  apiPost.mockReset();
});

test("Google sign-in returns to a safe next", async () => {
  stubSession(true);

  const location = await completeWith("?next=%2Fen%2Faccounts%2F42%3Ftab%3Dx");

  assert.equal(location.origin, APP_ORIGIN);
  assert.equal(`${location.pathname}${location.search}`, "/en/accounts/42?tab=x");
});

test("Google sign-in without next lands on the locale home", async () => {
  stubSession(true);

  const location = await completeWith("");

  assert.equal(location.origin, APP_ORIGIN);
  assert.equal(location.pathname, "/en");
});

for (const unsafe of ["//evil.example", "https://evil.example/", "/%2F%2Fevil.example", "/\\evil.example", "/api/auth/sign-out"]) {
  test(`Google sign-in ignores unsafe next ${JSON.stringify(unsafe)}`, async () => {
    stubSession(true);

    const location = await completeWith(`?next=${encodeURIComponent(unsafe)}`);

    assert.equal(location.origin, APP_ORIGIN);
    assert.equal(location.pathname, "/en");
  });
}

test("a pending 2FA challenge goes to MFA with next carried along", async () => {
  stubSession(false);

  const location = await completeWith("?next=%2Fen%2Fsettings");

  assert.equal(location.pathname, "/en/auth/mfa");
  assert.equal(location.searchParams.get("next"), "/en/settings");
});

test("a pending 2FA challenge drops an unsafe next", async () => {
  stubSession(false);

  const location = await completeWith(`?next=${encodeURIComponent("//evil.example")}`);

  assert.equal(location.pathname, "/en/auth/mfa");
  assert.equal(location.searchParams.has("next"), false);
});

test("signup markers smuggled in next are not replayed on a login", async () => {
  stubSession(true);

  const location = await completeWith(
    `?next=${encodeURIComponent("/en/settings?signup_completed=1&signup_method=x&tab=y")}`,
  );

  assert.equal(location.pathname, "/en/settings");
  assert.equal(location.searchParams.has("signup_completed"), false);
  assert.equal(location.searchParams.has("signup_method"), false);
  assert.equal(location.searchParams.get("tab"), "y");
});

test("a real Google signup still gets its completion markers on next", async () => {
  stubSession(true);
  apiPost.mockResolvedValue({ data: { outcome: "signup", method: "google" } });

  const location = await completeWith("?next=%2Fen%2Fsettings");

  assert.equal(location.pathname, "/en/settings");
  assert.equal(location.searchParams.get("signup_completed"), "1");
  assert.equal(location.searchParams.get("signup_source"), "auth_complete");
});

test("Google sign-in completes through the API's CSRF origin check", async () => {
  stubSession(true);
  // The API rejects a cookie-authenticated POST whose Origin is not the web
  // app's. This server-side call has no browser to supply one.
  apiPost.mockImplementation(
    async (_url: string, _body: unknown, config?: { headers?: Record<string, string> }) => {
      if (config?.headers?.Origin !== APP_ORIGIN) {
        throw Object.assign(new Error("Invalid request origin"), { status: 401 });
      }
      return { data: { outcome: "login", method: "google" } };
    },
  );

  const location = await completeWith("");

  assert.equal(location.origin, APP_ORIGIN);
  assert.equal(location.pathname, "/en");
});

test("a Google signup hands its landing source to the API", async () => {
  stubSession(true);
  const bodies: unknown[] = [];
  apiPost.mockImplementation(async (_url: string, body: unknown) => {
    bodies.push(body);
    return { data: { outcome: "signup", method: "google" } };
  });

  await completeWith("?landing_source=toolMortgage");

  assert.deepEqual(bodies, [
    {
      inviteToken: undefined,
      landingSource: "toolMortgage",
      landingVisitorId: undefined,
      locale: "en",
      referrerClass: undefined,
      signupVisitorId: undefined,
    },
  ]);
});

test("a Google signup from an AI assistant hands its referrer class to the API", async () => {
  stubSession(true);
  const bodies: unknown[] = [];
  apiPost.mockImplementation(async (_url: string, body: unknown) => {
    bodies.push(body);
    return { data: { outcome: "signup", method: "google" } };
  });

  await completeWith("?landing_source=toolMortgage&referrer_class=ai_assistant");

  assert.deepEqual(bodies, [
    {
      inviteToken: undefined,
      landingSource: "toolMortgage",
      landingVisitorId: undefined,
      locale: "en",
      referrerClass: "ai_assistant",
      signupVisitorId: undefined,
    },
  ]);
});

test("a Google signup from a website visit hands the visitor's PostHog id to the API", async () => {
  stubSession(true);
  const bodies: unknown[] = [];
  apiPost.mockImplementation(async (_url: string, body: unknown) => {
    bodies.push(body);
    return { data: { outcome: "signup", method: "google" } };
  });

  await completeWith("?landing_visitor=019d5d0b-d629-73b4-a00a-901f7c2392e9");

  assert.equal(
    (bodies[0] as { landingVisitorId?: string }).landingVisitorId,
    "019d5d0b-d629-73b4-a00a-901f7c2392e9",
  );
});

test("a Google signup hands the signup page's PostHog id to the API beside the website visitor's", async () => {
  stubSession(true);
  const bodies: unknown[] = [];
  apiPost.mockImplementation(async (_url: string, body: unknown) => {
    bodies.push(body);
    return { data: { outcome: "signup", method: "google" } };
  });

  await completeWith(
    "?landing_visitor=019d5d0b-d629-73b4-a00a-901f7c2392e9&signup_visitor=019d5d0c-1a2b-7c3d-8e4f-5a6b7c8d9e0f",
  );

  assert.deepEqual(
    [
      (bodies[0] as { landingVisitorId?: string }).landingVisitorId,
      (bodies[0] as { signupVisitorId?: string }).signupVisitorId,
    ],
    ["019d5d0b-d629-73b4-a00a-901f7c2392e9", "019d5d0c-1a2b-7c3d-8e4f-5a6b7c8d9e0f"],
  );
});

test("a Google signup from the demo banner hands fromDemo to the API", async () => {
  stubSession(true);
  const bodies: unknown[] = [];
  apiPost.mockImplementation(async (_url: string, body: unknown) => {
    bodies.push(body);
    return { data: { outcome: "signup", method: "google" } };
  });

  await completeWith("?from_demo=1");

  assert.equal((bodies[0] as { fromDemo?: boolean }).fromDemo, true);
});


test("Google sign-in shows email verification instructions with a safe destination and clears the provisional cookie", async () => {
  stubSession(true);
  apiPost.mockRejectedValue({ response: { data: { code: "account_reconnect_email_unverified" }, status: 400 } });

  const response = await GET(new NextRequest(`${APP_ORIGIN}/en/auth/complete?next=%2Fen%2Fsettings%3Ftab%3Dconnections`, {
    headers: { Cookie: "better-auth.session_token=provisional" },
  }));

  const location = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
  assert.equal(location.pathname, "/en/auth/check-email");
  assert.equal(location.searchParams.get("next"), "/en/settings?tab=connections");
  assert.equal(apiPost.mock.calls.at(-1)?.[1]?.next, "/en/settings?tab=connections");
  assert.match(response.headers.get("set-cookie") ?? "", /better-auth\.session_token=;.*Max-Age=0/);
});

test("an invited single sign-on signup hands off only the confirmed scope outside the URL", async () => {
  stubSession(true);
  const scope = "a".repeat(64);
  apiPost.mockResolvedValue({ data: { joinScope: scope, outcome: "signup", method: "oidc" } });
  const response = await GET(new NextRequest(`${APP_ORIGIN}/en/auth/complete?invite=synthetic`));
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.pathname, "/en/join");
  assert.equal(location.searchParams.get("joined"), "1");
  assert.equal(location.searchParams.get("signup_completed"), "1");
  assert.equal(response.cookies.get("wm-joined")?.value, scope);
  assert.ok(!location.href.includes(scope) && !location.href.includes("synthetic"));
});

test("only a newly provisioned provider account receives the signup flow id", async () => {
  stubSession(true);
  const flow = "f84a2f14-65b4-40e5-bc50-4ae247574d07";
  const next = encodeURIComponent("/en/home?signup_flow=injected&tab=first");
  const query = `?signup_flow=${flow}&next=${next}`;
  assert.equal((await completeWith(query)).searchParams.has("signup_flow"), false);
  apiPost.mockResolvedValue({ data: { outcome: "signup", method: "google" } });
  const result = await completeWith(query);
  assert.equal((await completeWith(`?signup_flow=${flow}`)).pathname, "/en/onboarding/account");
  assert.equal(result.searchParams.get("signup_flow"), flow);
  assert.equal(result.searchParams.get("tab"), "first");
  assert.equal((await completeWith(`?next=${next}`)).searchParams.has("signup_flow"), false);
  assert.equal((await completeWith(`${query}&invite=token`)).searchParams.has("signup_flow"), false);
});

test.each(["de", "fr", "it"])("Google sign-in to an API too old to know %s asks once more in English", async (locale) => {
  stubSession(true);
  apiPost.mockImplementation(async (_url: string, body: { locale: string }) => {
    if (body.locale === locale) throw { response: { data: { code: "bad_request" }, status: 400 } };
    return { data: { outcome: "login", method: "google" } };
  });

  const response = await GET(new NextRequest(`${APP_ORIGIN}/${locale}/auth/complete`));

  assert.deepEqual(apiPost.mock.calls.map(([, body]) => body.locale), [locale, "en"]);
  assert.equal(new URL(response.headers.get("location")!).pathname, `/${locale}`);
});
