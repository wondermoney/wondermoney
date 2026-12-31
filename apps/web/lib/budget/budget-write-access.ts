import "server-only";

import { redirect } from "next/navigation";

import { getServerApi } from "@/lib/api/api-server";
import { getHousehold } from "@/lib/api/household/useHousehold";
import { findMe } from "@/lib/household/permissions";

/** The wizard and calculator can be opened without going through the budget list. */
export async function getBudgetEditorApi(locale: string) {
  const api = await getServerApi(locale);
  const household = await getHousehold(api);
  if (findMe(household, null)?.role === "viewer") {
    redirect(`/${locale}/budgets`);
  }
  return api;
}
