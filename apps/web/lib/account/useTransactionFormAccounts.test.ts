// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, test } from "vitest";

import { useTransactionFormAccounts } from "./useTransactionFormAccounts";

test("losing edit access keeps the form's account without adding view-only accounts", () => {
  const account = (accountKey: number, myAccess: "read" | "write") => ({
    accountKey,
    myAccess,
  });
  const a = account(1, "write");
  const b = account(2, "read");
  const initialProps = { open: true, accounts: [a, b], canWrite: true };
  const { result, rerender } = renderHook(
    ({ open, accounts, canWrite }) =>
      useTransactionFormAccounts(open, accounts, canWrite),
    { initialProps },
  );
  expect(result.current.formAccounts).toEqual([a]);
  const changed = { open: true, accounts: [account(1, "read"), b], canWrite: false };
  rerender(changed);
  expect(result.current.editableAccounts).toEqual([]);
  expect(result.current.formAccounts).toEqual([account(1, "read")]);
  rerender({ ...changed, accounts: [b] });
  expect(result.current.formAccounts).toEqual([]);
  rerender({ ...changed, open: false });
  rerender(changed);
  expect(result.current.formAccounts).toEqual([]);
});
