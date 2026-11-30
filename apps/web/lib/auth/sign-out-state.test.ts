import assert from "node:assert/strict";

import { afterEach, test, vi } from "vitest";

import {
  clearSignedOut,
  hasSignedOut,
  signOutOnPurpose,
} from "./sign-out-state";

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authClient: auth }));

afterEach(() => {
  clearSignedOut();
  auth.signOut.mockReset();
});

test("a sign-out the person asked for is marked before the request goes out", async () => {
  const markedDuringRequest: boolean[] = [];
  auth.signOut.mockImplementation(async () => {
    markedDuringRequest.push(hasSignedOut());
    return { data: { success: true }, error: null };
  });

  await signOutOnPurpose();

  assert.deepEqual(markedDuringRequest, [true]);
  assert.equal(hasSignedOut(), true);
});

test("a sign-out the server refuses leaves the session's 401s reported again", async () => {
  const refusal = { data: null, error: { status: 500, statusText: "Error" } };
  auth.signOut.mockResolvedValue(refusal);

  assert.equal(await signOutOnPurpose(), refusal);
  assert.equal(hasSignedOut(), false);
});

test("a sign-out that never reaches the server is unmarked and still rejects", async () => {
  auth.signOut.mockRejectedValue(new TypeError("Failed to fetch"));

  await assert.rejects(signOutOnPurpose(), TypeError);
  assert.equal(hasSignedOut(), false);
});
