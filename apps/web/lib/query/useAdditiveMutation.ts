import {
  hashKey,
  onlineManager,
  type QueryKey,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";
import { useRef } from "react";

import {
  API_ERROR_CODE,
  getApiErrorCode,
  isAnswerLost,
  SaveUnconfirmedError,
} from "@/lib/api/errors";

/** A 5xx that says nothing was tried, unlike the rest: the server does not have the feature. */
const isLost = (error: unknown) =>
  isAnswerLost(error) &&
  getApiErrorCode(error) !== API_ERROR_CODE.FEATURE_DISABLED;

/**
 * `useMutation` for a request that adds something each time it is sent: a transaction, a goal, a
 * loan's fee. Its answer can get lost after the server saved it, and the form is still open.
 *
 * - A lost answer rejects with `SaveUnconfirmedError` and reads `lists` again. Until those on
 *   screen have been read, saving again only reads them; after that it is sent.
 * - The same request made twice at once (a double click) is sent once.
 * - Offline it fails at once: a paused request would be sent later, after the form is gone.
 *
 * It lowers the risk and cannot remove it: a server still working when the lists are read adds the
 * thing after them. An update that sets a value, or that the API refuses the second time, needs none
 * of this.
 */
export function useAdditiveMutation<TData, TVariables>({
  lists,
  mutationFn,
  ...options
}: Omit<
  UseMutationOptions<TData, Error, TVariables>,
  "mutationFn" | "networkMode" | "retry"
> & {
  /** Key prefixes of the queries that show what was added. */
  lists: readonly QueryKey[];
  mutationFn: (variables: TVariables) => Promise<TData>;
}) {
  const queryClient = useQueryClient();
  const isUnconfirmed = useRef(false);
  const sending = useRef(new Map<string, Promise<TData>>());

  const readLists = async () => {
    await Promise.all(
      lists.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
    // A read that failed, or waits for a connection, leaves its query invalidated. One the server
    // refuses (a loan with no schedule) would never succeed, so it holds nothing back.
    isUnconfirmed.current = lists.some((queryKey) =>
      queryClient
        .getQueryCache()
        .findAll({ queryKey, type: "active" })
        .some(
          ({ state }) =>
            state.isInvalidated &&
            (state.status !== "error" || isAnswerLost(state.error)),
        ),
    );
  };

  const send = async (variables: TVariables) => {
    if (isUnconfirmed.current) {
      await readLists();
      throw new SaveUnconfirmedError();
    }
    const wasOnline = onlineManager.isOnline();
    try {
      return await mutationFn(variables);
    } catch (error) {
      if (!wasOnline || !isLost(error)) throw error;
      isUnconfirmed.current = true;
      void readLists();
      throw new SaveUnconfirmedError(error);
    }
  };

  return useMutation({
    ...options,
    mutationFn: (variables) => {
      const key = hashKey([variables]);
      const current = sending.current.get(key);
      if (current) return current;
      const request = send(variables).finally(() =>
        sending.current.delete(key),
      );
      sending.current.set(key, request);
      return request;
    },
    networkMode: "always",
  });
}
