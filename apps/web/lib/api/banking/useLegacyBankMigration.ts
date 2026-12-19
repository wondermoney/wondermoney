import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "@/lib/api/api";
import { useUser } from "@/lib/auth/user-context";
import { invalidateAccounts, invalidateRequisitions } from "@/lib/utils/queryInvalidation";

import { BANK_CONNECTIONS_QUERY_KEY } from "./useBankConnections";
import { EXISTING_ACCOUNT_OFFERS_QUERY_KEY } from "./useExistingAccountOffers";
import { RECONNECT_CARD_QUESTIONS_QUERY_KEY } from "./useReconnectCardQuestions";

const endpoint = "/v1/banking/legacy-migration";
const migrationKey = ["banking", "legacy-migration"] as const;

interface LegacyBankMigrationOverview {
  legacyAccountCount: number;
  pending: { bankName: string; connectionKey: number }[];
}

interface LegacyBankMigrationCandidate {
  accountKey: number;
  accountName: string | null;
  currency: string;
  historyThrough: string | null;
  lastFour: string | null;
  sameIban: boolean;
}

export interface LegacyBankMigrationReview {
  accounts: {
    candidates: LegacyBankMigrationCandidate[];
    currency: string;
    lastFour: string | null;
    name: string | null;
    suggestedAccountKey: number | null;
  }[];
  bankName: string;
  status: "linked" | "review";
}

export type LegacyBankMigrationDecision =
  | { action: "link"; accountKey: number; candidate: number; historyThrough: string | null }
  | { action: "add" | "skip"; candidate: number };

export async function fetchLegacyBankMigrationOverview(client: AxiosInstance = api) {
  const { data } = await client.get<LegacyBankMigrationOverview>(endpoint);
  return data;
}

export async function fetchLegacyBankMigration(connectionKey: number, client: AxiosInstance = api) {
  const { data } = await client.get<LegacyBankMigrationReview>(`${endpoint}/${connectionKey}`);
  return data;
}

export async function submitLegacyBankMigration(
  connectionKey: number,
  decisions: LegacyBankMigrationDecision[],
  client: AxiosInstance = api,
) {
  const { data } = await client.post<{ accountsLinked: number }>(`${endpoint}/${connectionKey}`, { decisions });
  return data;
}

export function useLegacyBankMigrationOverview() {
  const user = useUser();
  return useQuery({
    enabled: Boolean(user?.id),
    queryFn: () => fetchLegacyBankMigrationOverview(),
    queryKey: [...migrationKey, user?.id],
  });
}

export function useLegacyBankMigration(connectionKey: number) {
  const user = useUser();
  return useQuery({
    enabled: Boolean(user?.id),
    queryFn: () => fetchLegacyBankMigration(connectionKey),
    queryKey: [...migrationKey, user?.id, connectionKey],
  });
}

export function useCompleteLegacyBankMigration(connectionKey: number) {
  const user = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (decisions: LegacyBankMigrationDecision[]) => submitLegacyBankMigration(connectionKey, decisions),
    onSuccess: () => Promise.all([
      invalidateAccounts(queryClient),
      invalidateRequisitions(queryClient),
      queryClient.invalidateQueries({ queryKey: BANK_CONNECTIONS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: EXISTING_ACCOUNT_OFFERS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: RECONNECT_CARD_QUESTIONS_QUERY_KEY }),
      queryClient.invalidateQueries({ exact: true, queryKey: [...migrationKey, user?.id] }),
    ]),
  });
}
