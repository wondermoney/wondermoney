import assert from "node:assert/strict";

import { test } from "vitest";

import {
  completeOfflineAccountCreation,
  createdAccountHref,
  findCreatedAccount,
} from "./offline-account-success";

test("manual account success closes, resets, notifies and opens CSV import in order", async () => {
  const calls: string[] = [];

  await completeOfflineAccountCreation({
    closeModal: () => calls.push("close"),
    resetForm: () => calls.push("reset"),
    notifySuccess: () => calls.push("toast"),
    onSuccess: () => {
      calls.push("open-import");
    },
  });

  assert.deepEqual(calls, [
    "close",
    "reset",
    "toast",
    "open-import",
  ]);
});

test("the created account is the one the list did not have before", () => {
  const before = [{ accountKey: 3 }, { accountKey: 7 }];
  const after = [{ accountKey: 3 }, { accountKey: 9 }, { accountKey: 7 }];

  assert.deepEqual(findCreatedAccount(before, after), { accountKey: 9 });
});

test("a list never loaded before counts as empty", () => {
  assert.deepEqual(findCreatedAccount(undefined, [{ accountKey: 6 }]), { accountKey: 6 });
});

test("more than one new account finds none rather than guess", () => {
  assert.equal(
    findCreatedAccount([{ accountKey: 1 }], [{ accountKey: 1 }, { accountKey: 4 }, { accountKey: 2 }]),
    null,
  );
  // Never loaded, and the household already had another: which one is new is unknown.
  assert.equal(findCreatedAccount(undefined, [{ accountKey: 5 }, { accountKey: 6 }]), null);
});

test("no new account, or no list after, finds none", () => {
  assert.equal(findCreatedAccount([{ accountKey: 1 }], [{ accountKey: 1 }]), null);
  assert.equal(findCreatedAccount([{ accountKey: 1 }], undefined), null);
});

test("a new account opens on its own page", () => {
  assert.equal(createdAccountHref({ accountKey: 42 }), "/accounts/42");
});
