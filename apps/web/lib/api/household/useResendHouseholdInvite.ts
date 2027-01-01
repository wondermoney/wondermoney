import {
  type QueryClient,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";

import api from "../api";
import type { ApiError } from "../errors";
import { householdQueryKeys } from "./queryKeys";
import type {
  CreateHouseholdInviteResponse,
} from "./types";

interface HouseholdResendClient {
  post: (url: string) => Promise<{ data: CreateHouseholdInviteResponse }>;
}

export async function resendHouseholdInvite(
  householdInviteKey: number,
  apiClient: HouseholdResendClient = api,
): Promise<CreateHouseholdInviteResponse> {
  const { data } = await apiClient.post(
    `/v1/household/invites/${householdInviteKey}/resend`,
  );
  return data;
}

function getResendHouseholdInviteMutationOptions(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  apiClient: HouseholdResendClient = api,
): UseMutationOptions<CreateHouseholdInviteResponse, ApiError, number> {
  return {
    mutationFn: (householdInviteKey) =>
      resendHouseholdInvite(householdInviteKey, apiClient),
    scope: { id: "household" },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: householdQueryKeys.all }),
  };
}

export default function useResendHouseholdInvite() {
  const queryClient = useQueryClient();
  return useMutation(getResendHouseholdInviteMutationOptions(queryClient));
}
