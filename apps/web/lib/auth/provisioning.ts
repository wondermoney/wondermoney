import { useSyncExternalStore } from "react";

/**
 * Whether the signed-in person's household may not exist yet. better-auth's session appears as
 * soon as a sign-up or sign-in answers, but the household is created by the `POST
 * /v1/auth/callback` that follows (`complete-auth.ts`). Until that answers, a new account's
 * requests are refused with a 400, so a query that runs on the sign-in and sign-up pages waits
 * for it.
 *
 * It stays true after a callback that failed: the session is then being signed out. The next
 * attempt, or a page load, starts it over.
 */
let provisioning = false;
const listeners = new Set<() => void>();

export function setProvisioning(value: boolean): void {
  if (provisioning === value) return;
  provisioning = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useIsProvisioning(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => provisioning,
    () => false,
  );
}
