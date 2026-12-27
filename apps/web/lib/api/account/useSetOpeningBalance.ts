import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { invalidateAccounts } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { isTerminalBackgroundOperationStatus } from "../background-operation/backgroundOperation";
import { useBackgroundOperation } from "../background-operation/useBackgroundOperation";

/**
 * Changes what a manual account opened on. The API answers once it is stored and rebuilds the
 * account's running balances in the background: this follows that run and then refreshes everything
 * the account feeds. Keep it mounted where the figures show, not in the form, which closes first.
 */
export function useSetOpeningBalance({
  onRebuildFailed,
}: {
  onRebuildFailed: () => void;
}) {
  const queryClient = useQueryClient();
  const [operationId, setOperationId] = useState<string>();
  const { data, isError } = useBackgroundOperation(operationId);
  const status = data?.status;
  const handled = useRef<string>(undefined);

  useEffect(() => {
    if (!operationId || handled.current === operationId) return;
    const finished = isTerminalBackgroundOperationStatus(status);
    if (!finished && !isError) return;
    handled.current = operationId;
    void invalidateAccounts(queryClient);
    if (finished && status !== "succeeded") onRebuildFailed();
  }, [isError, onRebuildFailed, operationId, queryClient, status]);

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
    onSuccess: setOperationId,
  });
}
