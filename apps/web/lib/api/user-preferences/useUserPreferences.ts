import { useQuery, type UseQueryOptions } from "@tanstack/react-query";

import api, { type GetClient } from "../api";
import { userPreferencesQueryKeys } from "./queryKeys";
import type { UserPreferences } from "./types";

export async function getUserPreferences(
  apiClient: GetClient<UserPreferences> = api,
): Promise<UserPreferences> {
  const { data } = await apiClient.get(
    "/v1/user/me/preferences",
  );
  return data;
}

export default function useUserPreferences<R = UserPreferences>(
  options?: Omit<
    UseQueryOptions<UserPreferences, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: userPreferencesQueryKeys.all,
    queryFn: () => getUserPreferences(),
    ...options,
  });
}
