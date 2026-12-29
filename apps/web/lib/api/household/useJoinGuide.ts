import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import api from "../api";
import { householdQueryKeys } from "./queryKeys";

const guide = z.object({
  hasAccounts: z.boolean(),
  joinScope: z.string(),
  role: z.enum(["admin", "member", "viewer"]),
});

export async function getJoinGuide(scope: string | null) {
  const { data } = await api.get<unknown>("/v1/household/join-guide");
  const result = guide.safeParse(data);
  return result.success && result.data.joinScope === scope ? result.data : null;
}

export function useJoinGuide(scope: string | null) {
  return useQuery({
    enabled: !!scope,
    gcTime: 0,
    queryFn: () => getJoinGuide(scope),
    queryKey: [...householdQueryKeys.all, "join-guide", scope],
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
}
