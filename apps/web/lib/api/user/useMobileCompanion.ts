import { useQuery } from "@tanstack/react-query";

import api from "../api";

export async function getMobileCompanion(client = api) {
  const { data } = await client.get<{ eligible: boolean }>(
    "/v1/user/me/mobile-companion",
  );
  return data.eligible === true;
}

export function useMobileCompanionQuery(enabled: boolean) {
  // Recheck when returning from pairing or switching back from the store.
  // Never show a cached offer before the first answer on this visit.
  return useQuery({
    queryKey: ["user", "me", "mobile-companion"],
    queryFn: () => getMobileCompanion(),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

export function useMobileCompanion(enabled: boolean) {
  const query = useMobileCompanionQuery(enabled);
  return enabled && query.isFetchedAfterMount && query.isSuccess && query.data;
}
