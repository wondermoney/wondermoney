"use client";

import { useState } from "react";

import type { Account } from "@/lib/api/account/useAccounts";

import { writableAccounts } from "./account-access";

/**
 * Losing edit access should neither close a transaction draft nor offer accounts the person
 * could never edit. Keep only the keys from opening time and always use fresh, visible accounts.
 */
export function useTransactionFormAccounts<T extends Pick<Account, "accountKey" | "myAccess">>(
  open: boolean,
  accounts: T[],
  canWrite = true,
) {
  const editableAccounts = canWrite ? writableAccounts(accounts) : [];
  const [openedWith, setOpenedWith] = useState<Set<number> | null>(null);
  if (!open && openedWith) setOpenedWith(null);
  if (open && !openedWith && editableAccounts.length)
    setOpenedWith(new Set(editableAccounts.map((account) => account.accountKey)));
  const formAccounts = open && openedWith
    ? accounts.filter((account) => openedWith.has(account.accountKey))
    : editableAccounts;
  return { editableAccounts, formAccounts };
}
