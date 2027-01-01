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
  isRequestKeyReusedError,
  SaveUnconfirmedError,
} from "@/lib/api/errors";
import {
  type KeyedRequestConfig,
  newRequestKey,
  sendWithRequestKey,
} from "@/lib/api/request-key";

/** A 5xx that says nothing was tried, unlike the rest: the server does not have the feature. */
const isLost = (error: unknown) =>
  isAnswerLost(error) &&
  getApiErrorCode(error) !== API_ERROR_CODE.FEATURE_DISABLED;

/**
 * `useMutation` for a request that adds something each time it is sent: a transaction, a goal, a
 * loan's fee. Its answer can get lost after the server saved it, and the form is still open.
 *
 * Each save has an `Idempotency-Key`, which `mutationFn` passes on to the API (`keyed`). It is made
 * when the save is first sent, and replaced once the save is confirmed or refused.
 *
 * - A lost answer rejects with `SaveUnconfirmedError` and reads `lists` again. The key is kept.
 * - The same save again is sent at once with that key, so the API makes it once.
 * - Changed since, it waits until the lists on screen have been read: until then, saving only reads
 *   them. Then it is sent with the kept key too. The API saves it only if the first one never
 *   arrived, and refuses it if it did. That is unconfirmed again, for the person to look, and only
 *   the save after it gets a key of its own.
 * - The same request made twice at once (a double click) is sent once.
 * - Offline it fails at once: a paused request would be sent later, after the form is gone.
 *
 * The key lives as long as the component: a form that is closed and unmounted after a lost answer
 * starts over. An update that sets a value, or that the API refuses the second time, needs none of
 * this.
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
  /** Sends the save, with `keyed` as (part of) its axios config. */
  mutationFn: (
    variables: TVariables,
    keyed: KeyedRequestConfig,
  ) => Promise<TData>;
}) {
  const queryClient = useQueryClient();
  /** The save whose answer was lost: its key, and what was last sent with it. */
  const unanswered = useRef<{ content: string; key: string } | null>(null);
  /** Whether the lists still have to be read since. */
  const isUnread = useRef(false);
  const sending = useRef(new Map<string, Promise<TData>>());

  const readLists = async () => {
    await Promise.all(
      lists.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
    // Confirmed while the lists were being read.
    if (!isUnread.current) return;
    // A read that failed, or waits for a connection, leaves its query invalidated. One the server
    // refuses (a loan with no schedule) would never succeed, so it holds nothing back.
    isUnread.current = lists.some((queryKey) =>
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

  const send = async (variables: TVariables, content: string) => {
    const earlier = unanswered.current;
    if (isUnread.current && earlier?.content !== content) {
      await readLists();
      throw new SaveUnconfirmedError();
    }
    const key = earlier?.key ?? newRequestKey();
    const wasOnline = onlineManager.isOnline();
    try {
      const data = await sendWithRequestKey(key, (keyed) =>
        mutationFn(variables, keyed),
      );
      if (unanswered.current?.key === key) {
        unanswered.current = null;
        isUnread.current = false;
      }
      return data;
    } catch (error) {
      if (isRequestKeyReusedError(error)) {
        // The earlier save had arrived, so its key is spent.
        unanswered.current = null;
      } else if (isLost(error) && (wasOnline || earlier)) {
        unanswered.current = { content, key };
      } else {
        // A refusal of a repeat (a rate limit, say) does not tell what became of the first one, so
        // `unanswered` stays.
        throw error;
      }
      isUnread.current = true;
      void readLists();
      throw new SaveUnconfirmedError(error);
    }
  };

  return useMutation({
    ...options,
    mutationFn: (variables) => {
      // With the lists, which name what the request's path does: the goal, the loan, the group.
      const content = hashKey([lists, variables]);
      const current = sending.current.get(content);
      if (current) return current;
      const request = send(variables, content).finally(() =>
        sending.current.delete(content),
      );
      sending.current.set(content, request);
      return request;
    },
    networkMode: "always",
  });
}
