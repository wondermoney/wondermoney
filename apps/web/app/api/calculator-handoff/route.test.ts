import assert from "node:assert/strict";

import { NextRequest } from "next/server";
import { test } from "vitest";

import {
  CALCULATOR_HANDOFF_COOKIE_NAME,
  decodeCalculatorHandoffCookie,
} from "@/lib/calculator-handoff/schema";

import { DELETE, POST } from "./route";

// The browser of a signed-in person sends better-auth's session cookie.
const SIGNED_IN = { cookie: "better-auth.session_token=t" } as const;

test("POST stores a validated budget handoff in an HttpOnly cookie and redirects a signed-in person to a clean URL with no amounts", async () => {
  const payload = {
    currency: "EUR",
    items: [
      {
        amount: 987.65,
        id: "mortgage_payment",
        recurrency: "MONTHLY",
        suggestedCategory: "MORTGAGE",
      },
    ],
    locale: "pt",
    source: "toolMortgage",
    target: "budget",
    version: 1,
  };

  const body = new URLSearchParams({ payload: JSON.stringify(payload) });
  const request = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    body: body.toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", ...SIGNED_IN },
    method: "POST",
  });

  const response = await POST(request);

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("cache-control"), "no-store, private");

  const location = response.headers.get("location");
  assert.ok(location);
  const destination = new URL(location);
  assert.equal(destination.pathname, "/pt/budgets/from-calculator");
  assert.equal(destination.search, "");
  assert.equal(destination.hash, "");
  assert.equal(location.includes("987"), false);

  const setCookie = response.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=lax/i);
  assert.match(setCookie, /Path=\//i);
  assert.match(setCookie, /Secure/i);

  const cookie = response.cookies.get(CALCULATOR_HANDOFF_COOKIE_NAME);
  assert.ok(cookie?.value);
  assert.deepEqual(decodeCalculatorHandoffCookie(cookie.value), payload);
});

test("POST redirects goal handoffs to /goals/from-calculator without amounts in the URL", async () => {
  const payload = {
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 125,
      presetKey: "irs_payable",
      targetAmount: 1500,
    },
    locale: "en",
    source: "toolIrsAnnual",
    target: "goal",
    version: 1,
  };

  const request = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    body: new URLSearchParams({ payload: JSON.stringify(payload) }).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", ...SIGNED_IN },
    method: "POST",
  });

  const response = await POST(request);
  assert.equal(response.status, 303);
  const location = response.headers.get("location") ?? "";
  assert.equal(new URL(location).pathname, "/en/goals/from-calculator");
  assert.equal(new URL(location).search, "");
  assert.equal(location.includes("1500"), false);
});

const NET_SALARY_HANDOFF = {
  currency: "EUR",
  incomes: [
    { amount: 1234.56, id: "net_salary", recurrency: "MONTHLY" },
    { amount: 2200.02, id: "salary_allowances", recurrency: "ANNUALLY" },
  ],
  items: [],
  locale: "pt",
  source: "toolNetSalary",
  target: "budget",
  version: 1,
};
const VISITOR_ID = "01938a6e-7c1f-7a3b-9d2e-4f5a6b7c8d9e";

function signedOutHandoff(fields: Record<string, string>) {
  return new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    body: new URLSearchParams(fields).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
}

test("POST sends a signed-out visitor to signup with the review screen as next, the website's attribution and the handoff kept", async () => {
  const response = await POST(
    signedOutHandoff({
      landing_source: "toolNetSalary",
      landing_visitor: VISITOR_ID,
      payload: JSON.stringify(NET_SALARY_HANDOFF),
      referrer_class: "search",
    }),
  );

  assert.equal(response.status, 303);
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.pathname, "/pt/auth/signup");
  assert.equal(location.searchParams.get("next"), "/pt/budgets/from-calculator");
  assert.equal(location.searchParams.get("landing_source"), "toolNetSalary");
  assert.equal(location.searchParams.get("referrer_class"), "search");
  assert.equal(location.searchParams.get("landing_visitor"), VISITOR_ID);
  // The figures stay in the cookie.
  assert.equal(location.toString().includes("1234"), false);
  assert.equal(location.toString().includes("2200"), false);
  const cookie = response.cookies.get(CALCULATOR_HANDOFF_COOKIE_NAME);
  assert.deepEqual(decodeCalculatorHandoffCookie(cookie?.value), NET_SALARY_HANDOFF);
});

test("POST sends a signed-out visitor to signup for a goal, dropping attribution that is malformed or missing", async () => {
  const goal = {
    currency: "EUR",
    goal: { presetKey: "savings_goal", targetAmount: 10000, targetMonths: 60 },
    locale: "es",
    source: "toolSavingsGoal",
    target: "goal",
    version: 1,
  };
  const response = await POST(
    signedOutHandoff({
      landing_source: "https://evil.example",
      landing_visitor: "not-an-id",
      payload: JSON.stringify(goal),
      referrer_class: "newsletter",
    }),
  );

  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.pathname, "/es/auth/signup");
  assert.deepEqual([...location.searchParams.keys()], ["next"]);
  assert.equal(location.searchParams.get("next"), "/es/goals/from-calculator");
});

test("POST ignores the website's attribution for a signed-in person", async () => {
  const request = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    body: new URLSearchParams({
      landing_source: "toolNetSalary",
      payload: JSON.stringify(NET_SALARY_HANDOFF),
    }).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", ...SIGNED_IN },
    method: "POST",
  });

  const location = new URL((await POST(request)).headers.get("location") ?? "");
  assert.equal(location.pathname, "/pt/budgets/from-calculator");
  assert.equal(location.search, "");
});

const FIRE_HANDOFF = {
  currency: "EUR",
  goal: {
    monthlyContributionTarget: 812.5,
    presetKey: "financial_independence",
    targetAmount: 685714,
  },
  locale: "pt",
  source: "pageFireCalculator",
  target: "goal",
  version: 1,
};

test("POST carries the FIRE goal to its review screen, signed in and through signup", async () => {
  const signedIn = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    body: new URLSearchParams({ payload: JSON.stringify(FIRE_HANDOFF) }).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", ...SIGNED_IN },
    method: "POST",
  });
  const signedOut = signedOutHandoff({
    landing_source: "pageFireCalculator",
    payload: JSON.stringify(FIRE_HANDOFF),
  });

  for (const [request, path] of [
    [signedIn, "/pt/goals/from-calculator"],
    [signedOut, "/pt/auth/signup"],
  ] as const) {
    const response = await POST(request);
    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(response.status, 303);
    assert.equal(location.pathname, path);
    assert.doesNotMatch(location.toString(), /685714|812/);
    assert.deepEqual(
      decodeCalculatorHandoffCookie(
        response.cookies.get(CALCULATOR_HANDOFF_COOKIE_NAME)?.value,
      ),
      FIRE_HANDOFF,
    );
  }
});

const ELECTRICITY_HANDOFF = {
  currency: "EUR",
  items: [
    {
      amount: 47.83,
      id: "electricity",
      recurrency: "MONTHLY",
      suggestedCategory: "ELECTRICITY",
    },
  ],
  locale: "es",
  source: "toolElectricityTariffComparison",
  target: "budget",
  version: 1,
};

const COMPOUND_INTEREST_HANDOFF = {
  ...FIRE_HANDOFF,
  goal: {
    monthlyContributionTarget: 212.5,
    presetKey: "investment_goal",
    targetAmount: 144573,
    targetMonths: 240,
  },
  source: "toolCompoundInterest",
};

const PORTA65_HANDOFF = {
  ...ELECTRICITY_HANDOFF,
  items: [
    {
      amount: 540.35,
      id: "rent_to_pay",
      recurrency: "MONTHLY",
      suggestedCategory: "RENT_AND_MAINTENANCE",
    },
  ],
  locale: "pt",
  source: "toolPorta65",
};

const EARLY_REPAYMENT_HANDOFF = {
  ...ELECTRICITY_HANDOFF,
  items: [
    {
      amount: 650.81,
      id: "loan_payment",
      recurrency: "MONTHLY",
      suggestedCategory: "LOAN",
    },
  ],
  source: "toolEarlyRepayment",
};

test("POST carries the electricity, rent and loan lines and the investment goal to their review screens, signed in and through signup", async () => {
  for (const [handoff, review] of [
    [ELECTRICITY_HANDOFF, "/es/budgets/from-calculator"],
    [COMPOUND_INTEREST_HANDOFF, "/pt/goals/from-calculator"],
    [PORTA65_HANDOFF, "/pt/budgets/from-calculator"],
    [EARLY_REPAYMENT_HANDOFF, "/es/budgets/from-calculator"],
    [
      { ...EARLY_REPAYMENT_HANDOFF, locale: "it", source: "toolPersonalLoan" },
      "/it/budgets/from-calculator",
    ],
  ] as const) {
    const fields = { payload: JSON.stringify(handoff) };
    const signedIn = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
      body: new URLSearchParams(fields).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", ...SIGNED_IN },
      method: "POST",
    });
    for (const request of [signedIn, signedOutHandoff(fields)]) {
      const response = await POST(request);
      const location = new URL(response.headers.get("location") ?? "");
      assert.equal(response.status, 303);
      assert.equal(location.searchParams.get("next") ?? location.pathname, review);
      assert.doesNotMatch(location.toString(), /47|144573|212|240|540|650|35|81/);
      assert.deepEqual(
        decodeCalculatorHandoffCookie(
          response.cookies.get(CALCULATOR_HANDOFF_COOKIE_NAME)?.value,
        ),
        handoff,
      );
    }
  }
});

test("POST sends a form from a calculator this version does not know to its own empty review screen, in its language", async () => {
  // The website can be a release ahead of the app.
  const unknown = { source: "toolFromTheFuture" };
  for (const [payload, path] of [
    [{ ...FIRE_HANDOFF, ...unknown }, "/pt/goals/from-calculator"],
    [{ ...FIRE_HANDOFF, ...unknown, locale: "it", version: 2 }, "/it/goals/from-calculator"],
    [{ ...FIRE_HANDOFF, ...unknown, locale: "fr", version: 2 }, "/fr/goals/from-calculator"],
    [{ ...FIRE_HANDOFF, ...unknown, locale: "de", version: 2 }, "/de/goals/from-calculator"],
    [{ ...ELECTRICITY_HANDOFF, ...unknown }, "/es/budgets/from-calculator"],
    // Whatever it does not say falls back on its own: the language last used here, and budgets.
    [{ ...FIRE_HANDOFF, ...unknown, locale: "//evil.example" }, "/es/goals/from-calculator"],
    [{ ...FIRE_HANDOFF, ...unknown, target: "portfolio" }, "/pt/budgets/from-calculator"],
    ["not json", "/es/budgets/from-calculator"],
    [null, "/es/budgets/from-calculator"],
  ] as const) {
    const request = signedOutHandoff({
      payload: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
    request.cookies.set("WONDERMONEY_LOCALE", "es");
    const response = await POST(request);
    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(response.status, 303);
    assert.equal(location.pathname, path);
    assert.doesNotMatch(location.toString(), /evil/);
    assert.equal(location.search, "");
    assert.equal(response.cookies.get(CALCULATOR_HANDOFF_COOKIE_NAME)?.value, "");
  }
});

test("POST rejects invalid JSON payloads with 400 and clears any handoff cookie", async () => {
  const request = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    body: JSON.stringify({ target: "budget", items: [] }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  const response = await POST(request);
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("cache-control"), "no-store, private");
  assert.equal(response.cookies.get(CALCULATOR_HANDOFF_COOKIE_NAME)?.value, "");
});

test("DELETE clears the handoff cookie and returns 204 no-store", async () => {
  const request = new NextRequest("https://app.wonder.money/api/calculator-handoff", {
    method: "DELETE",
  });

  const response = await DELETE(request);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("cache-control"), "no-store, private");
  assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/i);
});
