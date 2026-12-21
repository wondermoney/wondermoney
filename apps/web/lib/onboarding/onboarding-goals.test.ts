import assert from "node:assert/strict";

import { QueryClient } from "@tanstack/react-query";
import {
  dashboardLayoutForGoals,
  mergeDashboardLayout,
} from "@wondermoney/shared/dashboard-layout";
import { test, vi } from "vitest";

import { userPreferencesQueryKeys } from "@/lib/api/user-preferences/queryKeys";
import type {
  UpdateUserPreferencesInput,
  UserPreferences,
} from "@/lib/api/user-preferences/types";

import {
  saveOnboardingGoals,
  uploadStoredOnboardingGoals,
} from "./onboarding-goals";

vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: {} }));

/** An API that stores what it is sent, as `PATCH /v1/user/me/preferences` does. */
function fakeApi(stored: UserPreferences = { previewFeatures: false }) {
  const sent: UpdateUserPreferencesInput[] = [];
  return {
    sent,
    client: {
      patch: async <T>(_url: string, input: UpdateUserPreferencesInput) => {
        sent.push(input);
        Object.assign(stored, input);
        return { data: { ...stored } as T };
      },
    },
  };
}

function setup(stored?: UserPreferences) {
  const api = fakeApi(stored);
  const captured: string[][] = [];
  const queryClient = new QueryClient();
  return {
    api,
    captured,
    queryClient,
    deps: {
      queryClient,
      apiClient: api.client,
      capture: (goals: string[]) => captured.push(goals),
    },
  };
}

test("saves the chosen goals on the account, refreshes the cached preferences and records them", async () => {
  const { api, captured, queryClient, deps } = setup();

  assert.equal(await saveOnboardingGoals(["credit_card", "budget"], deps), true);

  assert.deepEqual(api.sent, [{ onboardingGoals: ["credit_card", "budget"] }]);
  assert.deepEqual(
    queryClient.getQueryData<UserPreferences>(userPreferencesQueryKeys.all)
      ?.onboardingGoals,
    ["credit_card", "budget"],
  );
  assert.deepEqual(captured, [["credit_card", "budget"]]);
});

test("keeps the home layout the account set from the goals, so the first Home already shows it", async () => {
  const { queryClient, deps } = setup();
  // The API answers with the layout it saved for a new person's first goals.
  const apiClient = {
    patch: async <T>(_url: string, input: UpdateUserPreferencesInput) =>
      ({
        data: {
          previewFeatures: false,
          dashboardLayout: dashboardLayoutForGoals(input.onboardingGoals ?? []),
          onboardingGoals: input.onboardingGoals,
        } as T,
      }),
  };

  await saveOnboardingGoals(["credit_card"], { ...deps, apiClient });

  const cached = queryClient.getQueryData<UserPreferences>(
    userPreferencesQueryKeys.all,
  );
  assert.deepEqual(
    mergeDashboardLayout(cached?.dashboardLayout)
      .slice(0, 3)
      .map((entry) => entry.id),
    ["net-worth", "credit-cards", "this-month"],
  );
});

test("saves and records nothing again when the account already holds these goals", async () => {
  const { api, captured, deps } = setup();

  await saveOnboardingGoals(["credit_card", "budget"], deps);
  assert.equal(await saveOnboardingGoals(["credit_card", "budget"], deps), false);
  assert.equal(await saveOnboardingGoals(["budget", "credit_card"], deps), true);

  assert.deepEqual(api.sent, [
    { onboardingGoals: ["credit_card", "budget"] },
    { onboardingGoals: ["budget", "credit_card"] },
  ]);
  assert.equal(captured.length, 2);
});

test("saves and records nothing without a goal this release knows", async () => {
  const { api, captured, deps } = setup();

  assert.equal(await saveOnboardingGoals([], deps), false);
  assert.equal(await saveOnboardingGoals(["a_goal_from_later"], deps), false);

  assert.deepEqual(api.sent, []);
  assert.deepEqual(captured, []);
});

test("records nothing when the account refuses the goals", async () => {
  const captured: string[][] = [];
  const failing = {
    patch: async () => {
      throw new Error("403");
    },
  };

  await assert.rejects(
    saveOnboardingGoals(["budget"], {
      queryClient: new QueryClient(),
      apiClient: failing,
      capture: (goals) => captured.push(goals),
    }),
  );
  assert.deepEqual(captured, []);
});

test("uploads the goals this browser kept while the account holds none, and only once", async () => {
  const stored: UserPreferences = { previewFeatures: false, onboardingGoals: [] };
  const { api, captured, deps } = setup(stored);

  assert.equal(
    await uploadStoredOnboardingGoals(stored.onboardingGoals, ["spending"], deps),
    true,
  );
  assert.equal(
    await uploadStoredOnboardingGoals(stored.onboardingGoals, ["spending"], deps),
    false,
  );

  assert.deepEqual(api.sent, [{ onboardingGoals: ["spending"] }]);
  assert.deepEqual(captured, [["spending"]]);
});

test("never replaces goals the account already holds", async () => {
  const { api, captured, deps } = setup();

  assert.equal(
    await uploadStoredOnboardingGoals(["credit_card"], ["spending"], deps),
    false,
  );
  assert.equal(
    await uploadStoredOnboardingGoals(["a_goal_from_later"], ["spending"], deps),
    false,
  );

  assert.deepEqual(api.sent, []);
  assert.deepEqual(captured, []);
});

test("uploads from an API that predates the goals, which reads as holding none", async () => {
  const { api, deps } = setup();

  assert.equal(await uploadStoredOnboardingGoals(undefined, ["budget"], deps), true);

  assert.deepEqual(api.sent, [{ onboardingGoals: ["budget"] }]);
});
