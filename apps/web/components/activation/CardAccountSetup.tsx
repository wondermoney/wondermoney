"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import type { Account } from "@/lib/api/account/useAccounts";

const AccountEditSheet = dynamic(
  () => import("@/components/account/AccountEditSheet"),
);

/** Save the account first, then collect its statement and due dates on the actual card settings. */
export function CardAccountSetup({
  onCancel,
  onDone,
}: {
  onCancel: () => void;
  onDone: (account: Account | null) => void;
}) {
  const [created, setCreated] = useState<Account | null>(null);
  if (created)
    return (
      <AccountEditSheet
        accountKey={created.accountKey}
        accountName={created.accountName ?? ""}
        isOpen
        isOwner
        startAsCreditCard
        onOpenChange={(open) => {
          if (!open) onDone(created);
        }}
      />
    );
  return (
    <AccountAddOfflineModal
      isOpen
      quickAdd
      closeModal={() => {}}
      onCancel={onCancel}
      onSuccess={(account) => (account ? setCreated(account) : onDone(null))}
    />
  );
}
