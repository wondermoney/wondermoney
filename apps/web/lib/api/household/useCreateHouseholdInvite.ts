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
  CreateHouseholdInviteInput,
  CreateHouseholdInviteResponse,
} from "./types";

interface HouseholdInvitePostClient {
  post: (
    url: string,
    input: CreateHouseholdInviteInput,
  ) => Promise<{ data: CreateHouseholdInviteResponse }>;
}

/** `role` defaults to member on the API; the form always sends one. */
export async function createHouseholdInvite(
  input: CreateHouseholdInviteInput,
  apiClient: HouseholdInvitePostClient = api,
): Promise<CreateHouseholdInviteResponse> {
  const { data } = await apiClient.post(
    "/v1/household/invites",
    input,
  );
  return data;
}

export function getCreateHouseholdInviteMutationOptions(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  apiClient: HouseholdInvitePostClient = api,
): UseMutationOptions<
  CreateHouseholdInviteResponse,
  ApiError,
  CreateHouseholdInviteInput
> {
  return {
    mutationFn: (input) => createHouseholdInvite(input, apiClient),
    scope: { id: "household" },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: householdQueryKeys.all }),
  };
}

export default function useCreateHouseholdInvite() {
  const queryClient = useQueryClient();
  return useMutation(getCreateHouseholdInviteMutationOptions(queryClient));
}
