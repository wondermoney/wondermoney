import assert from "node:assert/strict";

import { NextRequest } from "next/server";
import { test } from "vitest";

import { proxy } from "@/proxy";

type Visitor = {
  /** The browser's Accept-Language header. */
  browser?: string;
  /** The WONDERMONEY_LOCALE cookie. */
  cookie?: string;
  loggedIn?: boolean;
};

/** What the proxy answers: next-intl's routing first, then the session gate. */
function visit(url: string, { browser, cookie, loggedIn = false }: Visitor = {}) {
  const cookies = [
    ...(loggedIn ? ["better-auth.session_token=t"] : []),
    ...(cookie ? [`WONDERMONEY_LOCALE=${cookie}`] : []),
  ];
  return proxy(
    new NextRequest(url, {
      headers: {
        ...(browser ? { "accept-language": browser } : {}),
        ...(cookies.length > 0 ? { cookie: cookies.join("; ") } : {}),
      },
    }),
  );
}

async function redirectFor(url: string, visitor?: Visitor): Promise<URL | null> {
  const location = (await visit(url, visitor)).headers.get("location");
  return location ? new URL(location) : null;
}

/** The redirect's path and query, decoded enough to read `next`. */
async function pathFor(path: string, visitor?: Visitor): Promise<string | null> {
  const location = await redirectFor(`http://localhost:3000${path}`, visitor);
  if (!location) return null;
  const next = location.searchParams.get("next");
  return next === null
    ? `${location.pathname}${location.search}`
    : `${location.pathname} next=${next}`;
}

test("a logged-out visit to a protected page goes to login with the page as next", async () => {
  const location = await redirectFor(
    "http://localhost:3000/en/accounts/42?tab=transactions",
  );

  assert.ok(location);
  assert.equal(location.pathname, "/en/auth/login");
  assert.deepEqual(
    [...location.searchParams.entries()],
    [["next", "/en/accounts/42?tab=transactions"]],
  );
});

test("a logged-out visit to the landing page goes to login without next", async () => {
  const location = await redirectFor("http://localhost:3000/pt");

  assert.ok(location);
  assert.equal(location.pathname, "/pt/auth/login");
  assert.equal(location.search, "");
});

test("a logged-out visit to the landing page with a query keeps it as next", async () => {
  const location = await redirectFor("http://localhost:3000/pt?start=import");

  assert.ok(location);
  assert.equal(location.pathname, "/pt/auth/login");
  assert.deepEqual(
    [...location.searchParams.entries()],
    [["next", "/pt?start=import"]],
  );
});

test("a logged-out visit from an email keeps the campaign, the page's own query and its next", async () => {
  const campaign = "utm_source=wondermoney&utm_medium=email&utm_campaign=";
  for (const page of [
    `/pt?start=import&${campaign}activation_first_account`,
    `/en?bankKeyStep=resume&${campaign}activation_bank_key_waiting`,
    "/en?bankKeyStep=application_id",
    "/fr?bankKeyStep=application_id&bankKeyHandoff=email",
    `/pt/accounts/12?start=add&${campaign}activation_first_transactions`,
    `/es/accounts/12?start=import&${campaign}activation_first_transactions`,
    `/es/accounts/12?tab=statements&${campaign}card_payment_reminder`,
    `/it/accounts/12?start=import&${campaign}import_reminder`,
    `/it/budgets?${campaign}budget_alert&next=%2Fit%2Fbudgets`,
  ]) {
    const login = await redirectFor(`http://localhost:3000${page}`);
    assert.ok(login);
    assert.deepEqual([...login.searchParams.entries()], [["next", page]]);

    // Signing in reads it back, whole, from the login page.
    const back = await redirectFor(login.href, { loggedIn: true });
    assert.equal(`${back?.pathname}${back?.search}`, page);
  }
});

test("auth pages are not redirected, so next survives on the login page", async () => {
  assert.equal(
    await redirectFor("http://localhost:3000/en/auth/login?next=%2Fen%2Fsettings"),
    null,
  );
  assert.equal(
    await redirectFor("http://localhost:3000/en/auth/mfa?next=%2Fen%2Fsettings"),
    null,
  );
});

test("a signed-in visit to login with a safe next goes straight there", async () => {
  const location = await redirectFor(
    "http://localhost:3000/en/auth/login?next=%2Fen%2Fsettings%3Ftab%3Dsecurity",
    { loggedIn: true },
  );

  assert.ok(location);
  assert.equal(location.origin, "http://localhost:3000");
  assert.equal(`${location.pathname}${location.search}`, "/en/settings?tab=security");
});

test("a signed-in visit to login with an unsafe next goes home", async () => {
  const location = await redirectFor(
    "http://localhost:3000/en/auth/login?next=%2F%2Fevil.example",
    { loggedIn: true },
  );

  assert.ok(location);
  assert.equal(location.origin, "http://localhost:3000");
  assert.equal(location.pathname, "/en");
  assert.equal(location.search, "");
});

test("a signed-in visit to the demo link goes into the app without starting the demo", async () => {
  // The marketing site's "Try the demo" links to /auth/login?demo=1. A visitor who is
  // already signed in (to the demo or their own account) keeps that session.
  const location = await redirectFor(
    "http://localhost:3000/en/auth/login?demo=1",
    { loggedIn: true },
  );

  assert.ok(location);
  assert.equal(location.origin, "http://localhost:3000");
  assert.equal(`${location.pathname}${location.search}`, "/en");
});

test("a logged-out visit to the demo link reaches the sign-in page with the flag", async () => {
  assert.equal(await redirectFor("http://localhost:3000/en/auth/login?demo=1"), null);
});

test("a logged-out visit to an unprefixed page keeps it as a localised next", async () => {
  const location = await redirectFor("http://localhost:3000/accounts/42?tab=x");

  assert.ok(location);
  assert.equal(location.pathname, "/en/auth/login");
  assert.equal(location.searchParams.get("next"), "/en/accounts/42?tab=x");
});

test("a logged-out visit to first-run setup is let through", async () => {
  assert.equal(await redirectFor("http://localhost:3000/en/setup"), null);
  assert.equal(await redirectFor("http://localhost:3000/pt/setup"), null);
});

test("an email's unsubscribe link opens its page signed out and signed in", async () => {
  for (const loggedIn of [false, true]) {
    assert.equal(
      await redirectFor("http://localhost:3000/pt/unsubscribe?token=abc.def", { loggedIn }),
      null,
    );
  }
});

test("the share-preview image is served signed out, so invite links and the home page get it", async () => {
  for (const path of ["/en/opengraph-image", "/pt/opengraph-image"]) {
    assert.equal(await redirectFor(`http://localhost:3000${path}`), null, path);
  }
});

test("only the image itself is open: paths beside it still need sign-in", async () => {
  for (const path of ["/en/opengraph-image-x", "/en/opengraph-image/x", "/en/accounts/opengraph-image"]) {
    const location = await redirectFor(`http://localhost:3000${path}`);
    assert.ok(location, path);
    assert.equal(location.pathname, "/en/auth/login");
  }
});

test("only the unsubscribe page itself is open: neighbouring paths still need sign-in", async () => {
  for (const path of ["/en/unsubscribe-x", "/en/unsubscribe/x"]) {
    const location = await redirectFor(`http://localhost:3000${path}`);
    assert.ok(location, path);
    assert.equal(location.pathname, "/en/auth/login");
    assert.equal(location.searchParams.get("next"), path);
  }
});

test("an address without a language opens sign-in in the browser's language", async () => {
  for (const [browser, locale] of [
    ["pt", "pt"],
    ["pt-BR,pt;q=0.9,en;q=0.8", "pt"],
    ["fr-CA", "fr"],
    ["de-AT,de;q=0.9", "de"],
    ["es-419,en;q=0.5", "es"],
    // Quality decides, not the order they are written in.
    ["en;q=0.3,it;q=0.9", "it"],
    // The first supported language, past one the app does not have.
    ["ja,es;q=0.5", "es"],
    // Nothing supported, nothing readable, nothing sent.
    ["ja", "en"],
    ["*", "en"],
    ["???", "en"],
    [undefined, "en"],
  ] as const) {
    assert.equal(await pathFor("/", { browser }), `/${locale}/auth/login`, `browser: ${browser}`);
    assert.equal(
      await pathFor("/accounts/42?tab=x&page=2", { browser }),
      `/${locale}/auth/login next=/${locale}/accounts/42?tab=x&page=2`,
      `browser: ${browser}`,
    );
  }
});

test("the language cookie wins over the browser's, unless the app does not have it", async () => {
  assert.equal(await pathFor("/", { browser: "fr", cookie: "pt" }), "/pt/auth/login");
  assert.equal(
    await pathFor("/goals?view=done", { browser: "fr", cookie: "pt" }),
    "/pt/auth/login next=/pt/goals?view=done",
  );
  assert.equal(await pathFor("/", { browser: "fr", cookie: "xx" }), "/fr/auth/login");
});

test("a language in the address wins over the cookie and the browser", async () => {
  const visitor = { browser: "fr", cookie: "pt" };
  assert.equal(await pathFor("/es", visitor), "/es/auth/login");
  assert.equal(
    await pathFor("/en/accounts?tab=x", visitor),
    "/en/auth/login next=/en/accounts?tab=x",
  );
  // Typed in capitals, it is still that language, not a page called ES.
  assert.equal(await pathFor("/ES/accounts", visitor), "/es/auth/login next=/es/accounts");
});

test("the page asked for without a language opens after signing in, query included", async () => {
  for (const page of [
    "/?start=import",
    "/accounts/12?tab=statements&q=a%26b%20c",
    "/goals/from-calculator",
    "/budgets/from-calculator?x=1",
  ]) {
    const login = await redirectFor(`http://localhost:3000${page}`, { browser: "pt-PT" });
    assert.ok(login, page);
    assert.equal(login.pathname, "/pt/auth/login");
    const back = await redirectFor(login.href, { loggedIn: true });
    assert.equal(
      `${back?.pathname}${back?.search}`,
      page.startsWith("/?") ? `/pt${page.slice(1)}` : `/pt${page}`,
    );
  }
});

test("a signed-in visit without a language opens in the cookie's language, or the browser's", async () => {
  for (const [visitor, locale] of [
    [{ browser: "it-IT" }, "it"],
    [{ browser: "it-IT", cookie: "es" }, "es"],
    [{ browser: "ja" }, "en"],
  ] as const) {
    const signedIn = { ...visitor, loggedIn: true };
    assert.equal(await pathFor("/", signedIn), `/${locale}`);
    assert.equal(await pathFor("/accounts?tab=x", signedIn), `/${locale}/accounts?tab=x`);
    // Sign-in and the demo link lead straight into the app.
    assert.equal(await pathFor("/auth/login", signedIn), `/${locale}`);
    assert.equal(await pathFor("/auth/login?demo=1", signedIn), `/${locale}`);
    assert.equal(await pathFor("/auth/signup", signedIn), `/${locale}`);
  }
});

test("the open pages without a language agree with the gate and keep their query", async () => {
  for (const page of ["/auth/login?demo=1", "/join?token=t", "/faq", "/setup", "/unsubscribe?token=t"]) {
    assert.equal(await pathFor(page, { browser: "fr-CA" }), `/fr${page}`);
  }
});

test("an expired session without a language still clears its cookie and keeps the reason", async () => {
  const response = await visit(
    "http://localhost:3000/auth/login?reason=session-expired",
    { browser: "pt", loggedIn: true },
  );
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(`${location.pathname}${location.search}`, "/pt/auth/login?reason=session-expired");
  assert.ok(
    response.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token=;")),
  );
});

test("redirects are temporary and never cached, since they depend on the visitor", async () => {
  for (const [path, visitor] of [
    ["/", {}],
    ["/en/accounts", {}],
    ["/auth/login", {}],
    ["/", { loggedIn: true }],
    ["/en/auth/login", { loggedIn: true }],
  ] as const) {
    const response = await visit(`http://localhost:3000${path}`, visitor);
    assert.equal(response.status, 307, path);
    assert.equal(response.headers.get("cache-control"), "no-store, private", path);
  }
  // A page that is let through keeps the caching Next.js gives it.
  const page = await visit("http://localhost:3000/en/auth/login");
  assert.equal(page.headers.get("cache-control"), null);
});

test("no address sends a visitor to another site", async () => {
  for (const path of [
    "//evil.example/x",
    "///evil.example",
    "/%2F%2Fevil.example/x",
    "/%5Cevil.example",
    "/en//evil.example/x",
    "/PT//evil.example/x",
  ]) {
    for (const loggedIn of [false, true]) {
      const location = await redirectFor(`http://localhost:3000${path}`, { loggedIn });
      if (location) assert.equal(location.origin, "http://localhost:3000", path);
    }
  }
});
