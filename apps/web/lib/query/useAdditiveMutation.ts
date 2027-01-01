import {
  hashKey,
  onlineManager,
  type QueryKey,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";
import { useRef } from "react";
import { toast } from "sonner";

import {
  API_ERROR_CODE,
  getApiErrorCode,
  isAnswerLost,
  isRequestKeyReusedError,
  SAVE_UNCONFIRMED_TOAST_ID,
  SaveUnconfirmedError,
} from "@/lib/api/errors";
import {
  type KeyedRequestConfig,
  newRequestKey,
  sendWithRequestKey,
} from "@/lib/api/request-key";
import {
  currentOpening,
  isStillOpen,
  type Opening,
} from "@/lib/hooks/use-opening";

/** A 5xx that says nothing was tried, unlike the rest: the server does not have the feature. */
const isLost = (error: unknown) =>
  isAnswerLost(error) &&
  getApiErrorCode(error) !== API_ERROR_CODE.FEATURE_DISABLED;

/** A save whose answer was lost. */
interface Unconfirmed {
  /** What was last sent with the key. */
  content: string;
  /** Undefined once the API said that it had saved something else with it. */
  key?: string;
  /** The dialog it was sent from; undefined for a form on the page itself. */
  opening?: Opening;
  /** Whether the lists still have to be read since. */
  isUnread: boolean;
}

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
 * - The key belongs to one opening of the form. Closed (`useOpening`) and opened again, the same
 *   content is a new entry, with a key of its own once the lists have been read.
 * - The same request made twice at once (a double click) is sent once. From another opening of the
 *   form it is unconfirmed while the first is on its way: it may be a new entry or a repeat.
 * - Offline it fails at once: a paused request would be sent later, after the form is gone.
 *
 * What `lists` names (a goal, a loan, a group) has its own key. All of them end with the component:
 * a form that unmounts after a lost answer starts over. An update that sets a value, or that the
 * API refuses the second time, needs none of this.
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
  /** By the lists, which name what the request's path does: the goal, the loan, the group. */
  const unconfirmed = useRef(new Map<string, Unconfirmed>());
  const sending = useRef(
    new Map<string, { opening?: Opening; request: Promise<TData> }>(),
  );
  const parent = hashKey(lists);

  const readLists = async (save?: Unconfirmed) => {
    await Promise.all(
      lists.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
    if (!save) return;
    // A read that failed, or waits for a connection, leaves its query invalidated. One the server
    // refuses (a loan with no schedule) would never succeed, so it holds nothing back.
    save.isUnread = lists.some((queryKey) =>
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

  const send = async (
    variables: TVariables,
    content: string,
    opening?: Opening,
  ) => {
    const saves = unconfirmed.current;
    const last = saves.get(parent);
    const isReopened = !!last?.opening && !isStillOpen(last.opening);
    if (last?.isUnread && (isReopened || !last.key || last.content !== content)) {
      await readLists(last);
      throw new SaveUnconfirmedError();
    }
    const keptKey = isReopened ? undefined : last?.key;
    if (!keptKey) saves.delete(parent);
    const key = keptKey ?? newRequestKey();
    const wasOnline = onlineManager.isOnline();
    try {
      const data = await sendWithRequestKey(key, (keyed) =>
        mutationFn(variables, keyed),
      );
      if (saves.get(parent)?.key === key) saves.delete(parent);
      // Now confirmed: the warning would still ask to look for it before saving again.
      if (last) toast.dismiss(SAVE_UNCONFIRMED_TOAST_ID);
      return data;
    } catch (error) {
      const save: Unconfirmed = { content, isUnread: true, opening };
      // Reused: the earlier save had arrived, so its key is spent.
      if (!isRequestKeyReusedError(error)) {
        // A refusal of a repeat (a rate limit, say) does not tell what became of the first one, so
        // the first one stays unconfirmed.
        if (!isLost(error) || !(wasOnline || keptKey)) throw error;
        save.key = key;
      }
      saves.set(parent, save);
      void readLists(save);
      throw new SaveUnconfirmedError(error);
    }
  };

  return useMutation({
    ...options,
    mutationFn: (variables) => {
      const content = hashKey([lists, variables]);
      const opening = currentOpening();
      const current = sending.current.get(content);
      if (current) {
        if (current.opening === opening) return current.request;
        void readLists();
        throw new SaveUnconfirmedError();
      }
      const request = send(variables, content, opening).finally(() =>
        sending.current.delete(content),
      );
      sending.current.set(content, { opening, request });
      return request;
    },
    networkMode: "always",
  });
}
