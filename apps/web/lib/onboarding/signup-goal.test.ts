// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, test, vi } from "vitest";

import {
  consumeSignupGoal,
  rememberSignupGoal,
  SIGNUP_FLOW_PARAM,
} from "./signup-goal";

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

test("email goals are consumed once by the account created in this tab", () => {
  rememberSignupGoal("credit_card", { accountId: "new" });
  assert.equal(consumeSignupGoal("another"), null);
  rememberSignupGoal("exploring", { accountId: "new" });
  assert.equal(consumeSignupGoal("new"), "exploring");
  assert.equal(consumeSignupGoal("new"), null);
});

test("provider goals require the exact flow id and leave signup markers intact", () => {
  const callbackURL = new URL(
    "/en/auth/complete?next=/en/home",
    window.location.origin,
  );
  rememberSignupGoal("budget", { callbackURL });
  assert.equal(callbackURL.toString().includes("budget"), false);
  assert.ok(callbackURL.searchParams.get(SIGNUP_FLOW_PARAM));
  window.history.replaceState(null, "", "/en?signup_flow=invalid");
  assert.equal(consumeSignupGoal("new"), null);

  rememberSignupGoal("spending", { callbackURL });
  const flow = callbackURL.searchParams.get(SIGNUP_FLOW_PARAM);
  window.history.replaceState(
    { key: "x" },
    "",
    `/en?signup_completed=1&signup_flow=${flow}#first`,
  );
  assert.equal(consumeSignupGoal("new"), "spending");
  assert.equal(consumeSignupGoal("new"), null);
  assert.equal(window.location.search, "?signup_completed=1");
  assert.equal(window.location.hash, "#first");
  assert.deepEqual(window.history.state, { key: "x" });
});

test("an abandoned flow expires and storage failures do not block signup", () => {
  const now = Date.now();
  rememberSignupGoal("all_in_one", { accountId: "new" });
  vi.spyOn(Date, "now").mockReturnValue(now + 3600000);
  assert.equal(consumeSignupGoal("new"), null);

  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("storage unavailable");
  });
  const callbackURL = new URL("/en/auth/complete", window.location.origin);
  rememberSignupGoal("spending", { callbackURL });
  assert.equal(callbackURL.search, "");
  assert.equal(consumeSignupGoal("new"), null);
});
