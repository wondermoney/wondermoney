import { useSyncExternalStore } from "react";

import { track } from "@/lib/analytics/track";

/** Where the person opened the example, which is where "Add my own data" takes them back to. */
export type ExampleVisitSource = "first_run" | "home";

/**
 * Whether the person is looking at example data because they just asked to. Kept in this page's
 * memory and nowhere else, so a reload, a bookmark, a link or a new tab starts without it and
 * `ExampleShell` sends them to their own account.
 */
let visit: ExampleVisitSource | null = null;
let shells = 0;
const listeners = new Set<() => void>();

function setVisit(next: ExampleVisitSource | null) {
  visit = next;
  for (const listener of listeners) listener();
}

export function startExampleVisit(source: ExampleVisitSource) {
  setVisit(source);
  track("example_data_opened", { source });
}

/**
 * Keeps the visit while the example is on screen, and ends it once it is not, so going forward
 * again in the browser's history does not open it either. The end waits a turn: React mounts a
 * tree twice in development, and that is not leaving.
 */
export function holdExampleVisit(): () => void {
  shells += 1;
  return () => {
    shells -= 1;
    setTimeout(() => {
      if (shells === 0) setVisit(null);
    }, 0);
  };
}

export function useExampleVisit(): ExampleVisitSource | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => visit,
    () => null,
  );
}
