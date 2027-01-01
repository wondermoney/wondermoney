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
  UpdateHouseholdMemberRoleInput,
  UpdateHouseholdMemberRoleResponse,
} from "./types";

interface HouseholdMemberPatchClient {
  patch: (url: string, body: unknown) => Promise<{ data: UpdateHouseholdMemberRoleResponse }>;
}

export async function updateHouseholdMemberRole(
  { appuserKey, role }: UpdateHouseholdMemberRoleInput,
  apiClient: HouseholdMemberPatchClient = api,
): Promise<UpdateHouseholdMemberRoleResponse> {
  const { data } = await apiClient.patch(
    `/v1/household/members/${appuserKey}`,
    { role },
  );
  return data;
}

export function getUpdateHouseholdMemberRoleMutationOptions(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  apiClient: HouseholdMemberPatchClient = api,
): UseMutationOptions<
  UpdateHouseholdMemberRoleResponse,
  ApiError,
  UpdateHouseholdMemberRoleInput
> {
  return {
    mutationFn: (input) => updateHouseholdMemberRole(input, apiClient),
    scope: { id: "household" },
    // Someone else's role changed; what the caller sees and can do is the same.
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: householdQueryKeys.all }),
  };
}

export default function useUpdateHouseholdMemberRole() {
  const queryClient = useQueryClient();
  return useMutation(getUpdateHouseholdMemberRoleMutationOptions(queryClient));
}
