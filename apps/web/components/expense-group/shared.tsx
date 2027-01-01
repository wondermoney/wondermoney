"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  isDemoReadOnlyError,
  isHouseholdReadOnlyError,
  isSaveUnconfirmedError,
} from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { expenseGroupErrorKey } from "@/lib/expense-group/expense-group";

/** Enter in a field of an inline form must not submit the edit sheet's form around it. */
export const keepEnterInside = (
  event: React.KeyboardEvent<HTMLElement>,
  onEnter?: () => void,
) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  onEnter?.();
};

/**
 * The words for a refused group write: the API's reason when it has one this client knows, else
 * `fallback`. Null when it is already explained elsewhere: a 429, the demo, a viewer's read-only
 * write (`HouseholdReadOnlyNotifier`) or an answer that got lost (`SaveUnconfirmedNotifier`).
 */
export function useGroupErrorMessage() {
  const t = useTranslations("expenseGroups.errors");
  const tRoot = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();
  return (
    error: unknown,
    fallback: "save" | "load" = "save",
  ): string | null => {
    if (notifyIfRateLimited(error)) return null;
    if (isSaveUnconfirmedError(error)) return null;
    if (isHouseholdReadOnlyError(error)) return null;
    if (isDemoReadOnlyError(error)) {
      toast.error(tRoot("demo-read-only-title"), {
        description: tRoot("demo-read-only-description"),
      });
      return null;
    }
    const key = expenseGroupErrorKey(error);
    return t(key ?? fallback);
  };
}

/** The API's limit for a person's name in a group. */
export const MEMBER_NAME_MAX = 100;

/** Long enough to read a reason in. */
export const GROUP_ERROR_TOAST = { duration: 9000 };

/** A refused write as a toast, unless it is explained elsewhere. */
export function useGroupErrorToast() {
  const message = useGroupErrorMessage();
  return (error: unknown) => {
    const text = message(error);
    if (text) toast.error(text, GROUP_ERROR_TOAST);
  };
}
