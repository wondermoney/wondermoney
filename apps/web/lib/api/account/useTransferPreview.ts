import { useQuery } from "@tanstack/react-query";

import api from "../api";

type TransferPreview =
  | { kind: "bank" | "unavailable" }
  | { amount: number | null; currency: string; differentCurrency: boolean; kind: "manual" };

export function useTransferPreview(transactionKey: number, accountKey?: number, draft?: { transactionDate?: string; updatedAmount?: number }) {
  return useQuery({
    enabled: accountKey !== undefined,
    queryKey: ["transfer-preview", transactionKey, accountKey, draft],
    queryFn: async () => {
      const { data } = await api.get<TransferPreview>(`/v1/account/transaction/${transactionKey}/transfer-preview`, { params: { accountKey, ...draft } });
      return data;
    },
    retry: false,
    // Any edit can link or unlink the payment, so an earlier answer is never shown again.
    gcTime: 0,
    staleTime: 0,
  });
}
