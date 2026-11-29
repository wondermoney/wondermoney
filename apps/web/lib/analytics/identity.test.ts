import assert from "node:assert/strict";

import { test } from "vitest";

import { analyticsIdentityFor, applyAnalyticsIdentity } from "./identity";

const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";

/** posthog-js as far as identity goes: who it says events belong to, and what it was told. */
function posthogDouble(start: { distinctId?: string; identified?: boolean } = {}) {
  const state = {
    distinctId: start.distinctId ?? "019d5d0b-d629-73b4-a00a-901f7c2392e9",
    identified: start.identified ?? false,
    identifies: 0,
    resets: 0,
  };
  return {
    client: {
      get_distinct_id: () => state.distinctId,
      get_property: (name: string) =>
        name === "$user_state" ? (state.identified ? "identified" : "anonymous") : undefined,
      identify: (id: string) => {
        state.distinctId = id;
        state.identified = true;
        state.identifies += 1;
      },
      reset: () => {
        state.distinctId = "019d5d0b-0000-7000-8000-000000000000";
        state.identified = false;
        state.resets += 1;
      },
    },
    state,
  };
}

test("a signed-in person who allowed analytics and has not objected is identified with the account's id", () => {
  const target = analyticsIdentityFor({
    consent: "granted",
    serviceAnalytics: { distinctId: ACCOUNT_ID },
    signedIn: true,
  });
  const posthog = posthogDouble();

  applyAnalyticsIdentity(posthog.client, target);
  applyAnalyticsIdentity(posthog.client, target);

  assert.equal(posthog.state.distinctId, ACCOUNT_ID);
  assert.equal(posthog.state.identifies, 1);
});

test("nobody is identified without the analytics opt-in, after an objection, or signed out", () => {
  const cases = [
    { consent: "denied", serviceAnalytics: { distinctId: ACCOUNT_ID }, signedIn: true },
    { consent: null, serviceAnalytics: { distinctId: ACCOUNT_ID }, signedIn: true },
    { consent: "granted", serviceAnalytics: { distinctId: null }, signedIn: true },
    { consent: "granted", serviceAnalytics: {}, signedIn: true },
    { consent: "granted", serviceAnalytics: { distinctId: ACCOUNT_ID }, signedIn: false },
  ] as const;
  for (const input of cases) {
    const posthog = posthogDouble();
    applyAnalyticsIdentity(posthog.client, analyticsIdentityFor(input));
    assert.equal(posthog.state.identifies, 0, JSON.stringify(input));
  }
});

test("an objection, a withdrawn opt-in or signing out makes the next events anonymous again", () => {
  for (const input of [
    { consent: "granted", serviceAnalytics: { distinctId: null }, signedIn: true },
    { consent: "denied", serviceAnalytics: { distinctId: ACCOUNT_ID }, signedIn: true },
    { consent: "granted", serviceAnalytics: undefined, signedIn: false },
  ] as const) {
    const posthog = posthogDouble({ distinctId: ACCOUNT_ID, identified: true });

    applyAnalyticsIdentity(posthog.client, analyticsIdentityFor(input));

    assert.notEqual(posthog.state.distinctId, ACCOUNT_ID, JSON.stringify(input));
    assert.equal(posthog.state.resets, 1);
  }
});

test("while the server's answer is on its way, nothing changes", () => {
  const target = analyticsIdentityFor({ consent: "granted", serviceAnalytics: undefined, signedIn: true });
  const anonymous = posthogDouble();
  const identified = posthogDouble({ distinctId: ACCOUNT_ID, identified: true });

  applyAnalyticsIdentity(anonymous.client, target);
  applyAnalyticsIdentity(identified.client, target);

  assert.equal(anonymous.state.identifies + anonymous.state.resets, 0);
  assert.equal(identified.state.distinctId, ACCOUNT_ID);
});
