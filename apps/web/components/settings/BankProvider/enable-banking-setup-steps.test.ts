// @vitest-environment jsdom
import assert from "node:assert/strict";

import { ANALYTICS_BANK_KEY_SETUP_STEPS } from "@wondermoney/shared/analytics";
import { afterEach, test, vi } from "vitest";

import type { EnableBankingCredentialResponse } from "@/lib/api/user/useEnableBankingCredential";

import {
  ENABLE_BANKING_SETUP_STEP as STEP,
  ENABLE_BANKING_SETUP_STEPS,
  extractApplicationId,
  forgetRememberedStep,
  landingStepForError,
  readRememberedStep,
  rememberStep,
  resolveOpeningStep,
  resolveResumeStep,
  revisitStepForError,
  stepNumber,
} from "./enable-banking-setup-steps";

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const pending: EnableBankingCredentialResponse = {
  applicationId: null,
  lastValidatedAt: null,
  lastValidationError: null,
  pending: { expiresAt: "2026-12-03T00:00:00.000Z" },
  status: "pending",
};
const active: EnableBankingCredentialResponse = {
  applicationId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  lastValidatedAt: "2026-11-20T00:00:00.000Z",
  lastValidationError: null,
  pending: null,
  status: "active",
};

test("the step ids are the five steps, in order, and stay stable for analytics", () => {
  assert.deepEqual(ENABLE_BANKING_SETUP_STEPS, [
    "sign_in",
    "create_application",
    "activate",
    "application_id",
    "done",
  ]);
  assert.equal(stepNumber(STEP.signIn), 1);
  assert.equal(stepNumber(STEP.done), 5);
});

test("without a pending certificate the wizard starts at sign-in, or at most at creating the application", () => {
  assert.equal(resolveResumeStep(null, null), STEP.signIn);
  assert.equal(resolveResumeStep(null, STEP.signIn), STEP.signIn);
  assert.equal(resolveResumeStep(null, STEP.createApplication), STEP.createApplication);
  // Remembered past step 2, but the certificate lapsed or was never created.
  assert.equal(resolveResumeStep(null, STEP.activate), STEP.createApplication);
  assert.equal(resolveResumeStep(null, STEP.applicationId), STEP.createApplication);
  // An active key and a finished wizard: setting up another starts over.
  assert.equal(resolveResumeStep(active, STEP.done), STEP.signIn);
});

test("a pending certificate resumes at the remembered step from 2 to 4, else at step 2", () => {
  assert.equal(resolveResumeStep(pending, null), STEP.createApplication);
  assert.equal(resolveResumeStep(pending, STEP.signIn), STEP.createApplication);
  assert.equal(resolveResumeStep(pending, STEP.createApplication), STEP.createApplication);
  assert.equal(resolveResumeStep(pending, STEP.activate), STEP.activate);
  assert.equal(resolveResumeStep(pending, STEP.applicationId), STEP.applicationId);
  assert.equal(resolveResumeStep(pending, STEP.done), STEP.createApplication);
});

test("a link's step decides ahead of the remembered one, and opens signing in even with a certificate waiting", () => {
  assert.equal(resolveOpeningStep(pending, STEP.signIn, STEP.activate), STEP.signIn);
  assert.equal(resolveOpeningStep(pending, STEP.activate, STEP.applicationId), STEP.activate);
  assert.equal(resolveOpeningStep(null, STEP.applicationId, null), STEP.createApplication);
  // No step of its own: where they left off.
  assert.equal(resolveOpeningStep(pending, null, STEP.applicationId), STEP.applicationId);
  assert.equal(resolveOpeningStep(pending, null, STEP.signIn), STEP.createApplication);
});

test("the remembered step is per person, ignores junk, and survives blocked storage", () => {
  rememberStep("user-1", STEP.activate);
  assert.equal(readRememberedStep("user-1"), STEP.activate);
  assert.equal(readRememberedStep("user-2"), null);

  window.localStorage.setItem("wm:enable-banking-setup:step:user-2", "not-a-step");
  assert.equal(readRememberedStep("user-2"), null);

  forgetRememberedStep("user-1");
  assert.equal(readRememberedStep("user-1"), null);

  // Without a signed-in id nothing is read or written.
  rememberStep(undefined, STEP.activate);
  assert.equal(window.localStorage.length, 1);
  assert.equal(readRememberedStep(undefined), null);

  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  assert.doesNotThrow(() => rememberStep("user-1", STEP.activate));
  assert.equal(readRememberedStep("user-1"), null);
  assert.doesNotThrow(() => forgetRememberedStep("user-1"));
});

test.each([
  ["enable_banking_application_not_activated", STEP.activate, null],
  ["enable_banking_application_not_found", null, null],
  ["enable_banking_application_sandbox", STEP.createApplication, null],
  ["enable_banking_pending_credential_missing", STEP.createApplication, null],
  ["enable_banking_credential_refused", null, STEP.activate],
  ["totp_required", null, null],
  ["invalid_totp", null, null],
  ["session_not_fresh", null, null],
  ["something_else", null, null],
])("%s points to step %s, and moves to step %s", (code, revisit, landing) => {
  const error = { response: { data: { code } } };
  assert.equal(revisitStepForError(error), revisit);
  assert.equal(landingStepForError(error), landing);
});

test("neither an unknown application nor a refusal leads to creating a certificate", () => {
  for (const code of ["enable_banking_application_not_found", "enable_banking_credential_refused"]) {
    const error = { response: { data: { code } } };
    assert.notEqual(revisitStepForError(error), STEP.createApplication);
    assert.notEqual(landingStepForError(error), STEP.createApplication);
  }
});

test.each([
  ["the ID alone", "3fa85f64-5717-4562-b3fc-2c963f66afa6", "3fa85f64-5717-4562-b3fc-2c963f66afa6"],
  ["the ID with its label and spaces", "Application ID\n  3FA85F64-5717-4562-B3FC-2C963F66AFA6  Copy", "3FA85F64-5717-4562-B3FC-2C963F66AFA6"],
  ["an ID broken by a line break", "3fa85f64-5717-4562-\nb3fc-2c963f66afa6", "3fa85f64-5717-4562-b3fc-2c963f66afa6"],
  ["the first of two IDs", "3fa85f64-5717-4562-b3fc-2c963f66afa6 6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab", "3fa85f64-5717-4562-b3fc-2c963f66afa6"],
  ["no ID", "my bank app", null],
  ["half an ID", "3fa85f64-5717-4562", null],
  ["nothing", "", null],
])("reads the application ID from %s", (_case, value, expected) => {
  assert.equal(extractApplicationId(value), expected);
});

test("the steps are the ones analytics names, in the same order", () => {
  assert.deepEqual([...ENABLE_BANKING_SETUP_STEPS], [...ANALYTICS_BANK_KEY_SETUP_STEPS]);
});
