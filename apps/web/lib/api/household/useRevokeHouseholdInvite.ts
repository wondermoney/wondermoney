import {
  type QueryClient,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";

import api from "../api";
import type { ApiError } from "../errors";
import { householdQueryKeys } from "./queryKeys";
import type { HouseholdDeleteClient } from "./types";

export async function revokeHouseholdInvite(
  householdInviteKey: number,
  apiClient: HouseholdDeleteClient = api,
): Promise<void> {
  await apiClient.delete(`/v1/household/invites/${householdInviteKey}`);
}

export function getRevokeHouseholdInviteMutationOptions(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  apiClient: HouseholdDeleteClient = api,
): UseMutationOptions<void, ApiError, number> {
  return {
    mutationFn: (householdInviteKey) =>
      revokeHouseholdInvite(householdInviteKey, apiClient),
    scope: { id: "household" },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: householdQueryKeys.all }),
  };
}

export default function useRevokeHouseholdInvite() {
  const queryClient = useQueryClient();
  return useMutation(getRevokeHouseholdInviteMutationOptions(queryClient));
}
