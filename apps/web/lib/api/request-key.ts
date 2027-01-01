import { isRequestKeyInProgressError } from "./errors";

/**
 * Request keys: the API makes a change sent twice with one `Idempotency-Key` once, and answers the
 * second request as it answered the first. `useAdditiveMutation` keeps the key of a save;
 * `useMoveBudgetAmount` does for a move between plans. The key goes in the header only, never in a
 * URL, a log, an analytics event or a crash report.
 */

/** What a keyed request passes to axios. */
export interface KeyedRequestConfig {
  headers: { "Idempotency-Key": string };
}

/** The API already waits about ten seconds itself before it says the first one is still running. */
const IN_PROGRESS_RETRIES = 3;
const IN_PROGRESS_WAIT_MS = 1_000;

/** A random key. `crypto.randomUUID` is missing on a self-hosted server without HTTPS. */
export const newRequestKey = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/**
 * Sends a request with its key, and again with the same key while the API says the first one is
 * still being worked on. Still unanswered after that, or failing in between, it rejects with that
 * "still being worked on", which `isAnswerLost` counts as lost: the first one may yet be saved,
 * whatever a later attempt was refused for.
 */
export async function sendWithRequestKey<TData>(
  key: string,
  send: (keyed: KeyedRequestConfig) => Promise<TData>,
): Promise<TData> {
  let inProgress: unknown;
  for (let retries = 0; ; retries++) {
    try {
      return await send({ headers: { "Idempotency-Key": key } });
    } catch (error) {
      const isInProgress = isRequestKeyInProgressError(error);
      if (isInProgress) inProgress = error;
      if (!inProgress) throw error;
      if (!isInProgress || retries === IN_PROGRESS_RETRIES) throw inProgress;
      await new Promise((resolve) => setTimeout(resolve, IN_PROGRESS_WAIT_MS));
    }
  }
}
