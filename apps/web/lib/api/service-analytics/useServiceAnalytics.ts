import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useUser } from "@/lib/auth/user-context";

import api from "../api";

/**
 * The person's analytics and crash report switches, kept on their account so they follow them to
 * every browser and the mobile app. `enabled` is analytics: the pseudonymous service events the API
 * records (the privacy policy's "Service events") and the apps' usage events. `available` is false
 * on a server that records no service events.
 */
export interface ServiceAnalytics {
  available: boolean;
  /** The apps' crash reports (Sentry). Absent on an older server. */
  crashReportsEnabled?: boolean;
  /**
   * The id the app identifies the person with in its own analytics (`lib/analytics/identity.ts`):
   * the account's, or null after an objection and for the demo account. Absent on an older server.
   */
  distinctId?: null | string;
  enabled: boolean;
}

export const serviceAnalyticsQueryKey = [
  "user",
  "me",
  "service-analytics",
] as const;

const PATH = "/v1/user/me/service-analytics";

export function useServiceAnalytics(options: { enabled?: boolean } = {}) {
  const userId = useUser()?.id;
  return useQuery({
    enabled: !!userId && options.enabled !== false,
    queryKey: [...serviceAnalyticsQueryKey, userId],
    queryFn: async ({ signal }) =>
      (await api.get<ServiceAnalytics>(PATH, { signal })).data,
  });
}

export type ServiceAnalyticsUpdate =
  { crashReportsEnabled: boolean } | { enabled: boolean };

export function useUpdateServiceAnalytics() {
  const queryClient = useQueryClient();
  const userId = useUser()?.id;
  const queryKey = [...serviceAnalyticsQueryKey, userId];
  return useMutation({
    mutationFn: async (update: ServiceAnalyticsUpdate) =>
      (await api.put<ServiceAnalytics>(PATH, update)).data,
    onMutate: () => ({ queryKey }),
    scope: { id: "service-analytics" },
    onSuccess: (data, _update, context) => {
      queryClient.setQueryData(context?.queryKey ?? queryKey, data);
    },
    onError: (_error, _update, context) =>
      queryClient.invalidateQueries({
        queryKey: context?.queryKey ?? queryKey,
        exact: true,
      }),
  });
}
