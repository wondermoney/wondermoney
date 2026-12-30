import { hasRealTransaction } from "@/lib/account/real-transactions";
import useTransactions from "@/lib/api/account/useTransactions";
import { useHomeToday } from "@/lib/home/useHomeToday";
import {
  type MemberFilter,
  memberKeysFor,
} from "@/lib/household/member-attribution";

export const LATEST_SHOWN = 6;

export function useHomeLatestTransactions(
  member: MemberFilter,
  enabled = true,
) {
  const today = useHomeToday();
  const memberKeys = memberKeysFor(member);
  const latest = useTransactions(
    {
      // More than are shown, for the loans the last days' transactions repaid.
      limit: 50,
      toDate: today,
      ...(memberKeys ? { memberKeys } : {}),
    },
    { enabled },
  );
  return { latest, memberKeys, today };
}

export function useChecklistTransactions(
  member: MemberFilter,
  latestVisible: boolean,
) {
  // Observe the visible section without starting a list request of our own.
  // A real row proves the household has one. An empty page cannot rule out
  // a future date or another member's transaction.
  const { latest } = useHomeLatestTransactions(member, false);
  const found =
    latestVisible &&
    !latest.isPlaceholderData &&
    !latest.isError &&
    hasRealTransaction(latest.data?.transactions);
  const checkHousehold =
    !latestVisible ||
    (!found &&
      (latest.failureCount > 0 ||
        (!latest.isPending && !latest.isPlaceholderData)));
  const { data } = useTransactions(
    { includeEmptyAccounts: true, limit: 1 },
    { enabled: checkHousehold },
  );
  return found || hasRealTransaction(data?.transactions);
}
