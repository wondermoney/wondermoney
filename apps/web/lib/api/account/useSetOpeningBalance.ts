import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import { invalidateAccounts } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { isTerminalBackgroundOperationStatus } from "../background-operation/backgroundOperation";
import type { BackgroundOperationResponse } from "../background-operation/useBackgroundOperation";

const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 60;

/**
 * Changes what a manual account opened on. The API answers once it is stored and rebuilds the
 * account's running balances in the background: this follows that run and then refreshes everything
 * the account feeds. It is followed outside the component, so leaving the page does not stop it.
 */
export function useSetOpeningBalance({
  onRebuildFailed,
}: {
  onRebuildFailed: () => void;
}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      accountKey,
      openingBalance,
    }: {
      accountKey: number;
      openingBalance: number;
    }) => {
      const response = await api.patch<{ operationId: string }>(
        `/v1/account/${accountKey}`,
        { openingBalance },
      );
      return response.data.operationId;
    },
    // Not returned: the save is done, and the form need not wait for the rebuild.
    onSuccess: (operationId) => {
      void rebuildStatus(queryClient, operationId).then((status) => {
        void invalidateAccounts(queryClient);
        if (status && status !== "succeeded") onRebuildFailed();
      });
    },
  });
}

/** How the rebuild ended; undefined when that could not be read, or it is still going after two minutes. */
async function rebuildStatus(
  queryClient: QueryClient,
  operationId: string,
): Promise<string | undefined> {
  for (let poll = 0; poll < MAX_POLLS; poll++) {
    const operation = await queryClient
      .fetchQuery({
        queryKey: ["background-operation", operationId],
        queryFn: () =>
          api
            .get<BackgroundOperationResponse>(`/v1/operations/${operationId}`)
            .then((response) => response.data),
        retry: 3,
        staleTime: 0,
      })
      .catch(() => null);
    if (!operation) return undefined;
    if (isTerminalBackgroundOperationStatus(operation.status))
      return operation.status;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  return undefined;
}
