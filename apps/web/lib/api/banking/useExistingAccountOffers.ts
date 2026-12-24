import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "@/lib/api/api";
import { BANK_CONNECTIONS_QUERY_KEY } from "@/lib/api/banking/useBankConnections";
import { expenseGroupKeys } from "@/lib/api/expense-group/keys";
import { loanDetailsRootKey } from "@/lib/api/loan/keys";
import {
  invalidateAccounts,
  invalidateRequisitions,
} from "@/lib/utils/queryInvalidation";

/**
 * `GET /v1/banking/existing-account-offers` (apps/api
 * `services/enable-banking/existing-account-offer.service.ts`): accounts the
 * person's bank link shared that another member had already linked (the same
 * IBAN at the same bank, a joint account). The link added nothing for them and
 * waits for the person to choose. An offer names the household's account and
 * who linked it, nothing else of it.
 */
export interface ExistingAccountOffer {
  offerId: number;
  connectionId: number;
  institutionName: string;
  /** The account as the person's own bank named it. */
  sessionAccountName: string | null;
  /** The last four characters of its IBAN. */
  ibanEnding: string | null;
  currency: string | null;
  existingAccount: { accountName: string | null };
  linkedBy: { firstName: string | null; lastName: string | null };
}

export interface ExistingAccountOffersResponse {
  offers: ExistingAccountOffer[];
}

/**
 * `use_existing`: access to the household's account, nothing stored twice.
 * `add_separate`: a separate account of the person's own, on purpose.
 */
export type ExistingAccountChoice = "add_separate" | "use_existing";

export const EXISTING_ACCOUNT_OFFERS_QUERY_KEY = [
  "banking",
  "existing-account-offers",
] as const;

export async function getExistingAccountOffers(
  apiClient: Pick<AxiosInstance, "get"> = api,
): Promise<ExistingAccountOffersResponse> {
  const { data } = await apiClient.get<ExistingAccountOffersResponse>(
    "/v1/banking/existing-account-offers",
  );
  return data;
}

export async function decideExistingAccountOffer(
  input: { offerId: number; choice: ExistingAccountChoice },
  apiClient: Pick<AxiosInstance, "post"> = api,
): Promise<{ accountKey: number; choice: ExistingAccountChoice }> {
  const { data } = await apiClient.post<{
    accountKey: number;
    choice: ExistingAccountChoice;
  }>(`/v1/banking/existing-account-offers/${input.offerId}`, {
    choice: input.choice,
  });
  return data;
}

export function useExistingAccountOffers(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: EXISTING_ACCOUNT_OFFERS_QUERY_KEY,
    queryFn: () => getExistingAccountOffers(),
    enabled: options?.enabled ?? true,
  });
}

/**
 * Carries out the choice. Either way the accounts change (one becomes visible,
 * or a new one is added), and a connection left with nothing may be removed.
 */
export function useDecideExistingAccountOffer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { offerId: number; choice: ExistingAccountChoice }) =>
      decideExistingAccountOffer(input),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: EXISTING_ACCOUNT_OFFERS_QUERY_KEY,
        }),
        queryClient.invalidateQueries({ queryKey: BANK_CONNECTIONS_QUERY_KEY }),
        invalidateRequisitions(queryClient),
        // Net worth among them.
        invalidateAccounts(queryClient),
        // Using the household's account can give the person access to a private
        // one: its rows now show in the groups and loans that hold them.
        queryClient.invalidateQueries({ queryKey: expenseGroupKeys.all }),
        queryClient.invalidateQueries({
          queryKey: loanDetailsRootKey,
          predicate: (query) => query.queryKey[2] === "repayments",
        }),
      ]);
    },
  });
}
