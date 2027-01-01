import { useQuery, type UseQueryOptions } from "@tanstack/react-query";

import api, { type GetClient } from "../api";
import type { ApiError } from "../errors";
import { emailNotificationPreferenceQueryKeys } from "./queryKeys";
import type {
  EmailNotificationPreferencesResponse,
} from "./types";

export async function getEmailNotificationPreferences(
  apiClient: GetClient<EmailNotificationPreferencesResponse> = api,
): Promise<EmailNotificationPreferencesResponse> {
  const { data } = await apiClient.get(
    "/v1/user/me/email-notification-preferences",
  );
  return data;
}

export default function useEmailNotificationPreferences<
  R = EmailNotificationPreferencesResponse,
>(
  options?: Omit<
    UseQueryOptions<
      EmailNotificationPreferencesResponse,
      ApiError,
      R
    >,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: emailNotificationPreferenceQueryKeys.all,
    queryFn: () => getEmailNotificationPreferences(),
    ...options,
  });
}
