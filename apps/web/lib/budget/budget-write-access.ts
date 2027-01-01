import "server-only";

import { redirect, unstable_rethrow } from "next/navigation";

import { getServerApi } from "@/lib/api/api-server";
import { getHousehold } from "@/lib/api/household/useHousehold";
import { findMe } from "@/lib/household/permissions";

/**
 * The wizard and calculator can be opened without going through the budget list. The rule is the
 * pages' own (`useHouseholdWriteAccess`): a household that can't be read for a moment leaves the
 * person a writer, and the API refuses a viewer's budget.
 */
export async function getBudgetEditorApi(locale: string) {
  const api = await getServerApi(locale);
  const household = await getHousehold(api).catch((error: unknown) => {
    // Next's own redirects, such as the one to signing in, are thrown too.
    unstable_rethrow(error);
    return undefined;
  });
  if (household && findMe(household, null)?.role === "viewer") {
    redirect(`/${locale}/budgets`);
  }
  return api;
}
