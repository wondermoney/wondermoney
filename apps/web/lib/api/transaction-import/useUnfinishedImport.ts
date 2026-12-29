import { useQuery } from "@tanstack/react-query";

import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import { useUser } from "@/lib/auth/user-context";

import api from "../api";
import type { ImportFormat } from "./useTransactionImport";

export type UnfinishedImport =
  | { kind: "transactions"; id: string; format: ImportFormat; until: string }
  | {
      kind: "portfolio";
      id: number;
      format: "positions" | "trades";
      until: string;
    };

export async function getUnfinishedImport() {
  const { data } = await api.get<{ session: UnfinishedImport | null }>(
    "/v1/user/me/unfinished-import",
  );
  return data.session;
}

export function useUnfinishedImport(enabled = true) {
  const user = useUser();
  const storage = useConfirmedFeature((features) => features.fileStorage);
  return useQuery({
    enabled: enabled && storage && !!user,
    gcTime: 0,
    queryFn: getUnfinishedImport,
    queryKey: ["unfinished-import", user?.id],
    refetchOnMount: "always",
    staleTime: 0,
  });
}
