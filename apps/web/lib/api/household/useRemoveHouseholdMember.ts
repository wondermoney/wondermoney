import {
  type QueryClient,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";

import api from "../api";
import type { ApiError } from "../errors";
import type { HouseholdDeleteClient } from "./types";

export async function removeHouseholdMember(
  appuserKey: number,
  apiClient: HouseholdDeleteClient = api,
): Promise<void> {
  await apiClient.delete(`/v1/household/members/${appuserKey}`);
}

// Removing a member (or leaving) changes the whole shared picture — accounts,
// transactions, budgets, goals, portfolios — so invalidate every query.
export function getRemoveHouseholdMemberMutationOptions(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  apiClient: HouseholdDeleteClient = api,
): UseMutationOptions<void, ApiError, number> {
  return {
    mutationFn: (appuserKey) => removeHouseholdMember(appuserKey, apiClient),
    scope: { id: "household" },
    onSuccess: () => queryClient.invalidateQueries(),
  };
}

export default function useRemoveHouseholdMember() {
  const queryClient = useQueryClient();
  return useMutation(getRemoveHouseholdMemberMutationOptions(queryClient));
}
