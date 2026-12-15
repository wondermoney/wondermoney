interface CompleteOfflineAccountCreationOptions {
  closeModal: () => void;
  resetForm: () => void;
  notifySuccess: () => void;
  onSuccess?: () => void | Promise<void>;
}

/**
 * After `useCreateOfflineAccount` succeeded. The hook has already refetched the accounts (React
 * Query awaits its `onSuccess` before the caller's), so this does not refetch them again.
 */
export async function completeOfflineAccountCreation({
  closeModal,
  resetForm,
  notifySuccess,
  onSuccess,
}: CompleteOfflineAccountCreationOptions): Promise<void> {
  closeModal();
  resetForm();
  notifySuccess();
  await onSuccess?.();
}

/**
 * The account a create just added, from the account list before and after it. Creating a manual
 * account answers no body, so this is how the next screen finds it: the one account the list did
 * not have before. A list never loaded before counts as empty. Anything else (no new account, or
 * more than one, as when another member added one meanwhile) finds none rather than guess, and
 * the caller stays where it would have gone without it.
 */
export function findCreatedAccount<Account extends { accountKey: number }>(
  before: readonly Account[] | undefined,
  after: readonly Account[] | undefined,
): Account | null {
  const known = new Set((before ?? []).map((account) => account.accountKey));
  const created = (after ?? []).filter(
    (account) => !known.has(account.accountKey),
  );
  return created.length === 1 ? created[0]! : null;
}

/** Where a new manual account leads: its own page, which offers its first transactions. */
export function createdAccountHref(account: { accountKey: number }): string {
  return `/accounts/${account.accountKey}`;
}
