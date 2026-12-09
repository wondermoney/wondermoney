"use client";

import posthog from "posthog-js";
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

/** SDK initialization is imperative; identity must also observe when it finishes. */
export function notifyAnalyticsReady() {
  for (const listener of listeners) listener();
}

export function useAnalyticsReady() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => !!posthog.__loaded,
    () => false,
  );
}
