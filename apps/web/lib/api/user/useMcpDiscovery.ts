import { useQuery } from "@tanstack/react-query";

import api from "../api";

export async function getMcpDiscovery() {
  const { data } = await api.get<{ eligible: boolean }>(
    "/v1/user/me/mcp-discovery",
  );
  return data.eligible === true;
}

export function useMcpDiscovery(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["user", "me", "mcp-discovery"],
    queryFn: getMcpDiscovery,
    // Connections are made outside this tab. Never show a cached invitation on return.
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
