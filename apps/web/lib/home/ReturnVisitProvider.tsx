"use client";

import { ReturnVisit } from "@wondermoney/shared/return-visit";
import { useSearchParams } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

import { usePathname } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import useProfile from "@/lib/api/user/useProfile";

const VisitContext = createContext<{
  visit: ReturnVisit;
  offeredAt: number | null;
} | null>(null);
export const useReturnVisit = () => useContext(VisitContext);

const storage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

/** Count every signed-in route, including visits that never reach Home. */
export function ReturnVisitProvider({ children }: { children: ReactNode }) {
  const profile = useProfile({ fetch: false });
  const scope =
    profile.isSuccess && profile.data.demo === false
      ? profile.data.reviewScope
      : undefined;
  const pathname = usePathname();
  const params = useSearchParams();
  const plainHome = pathname === "/" && !params.size;
  const redirected = useRef(false);
  const visit = useMemo(
    () =>
      new ReturnVisit(storage, scope ?? "", (action) =>
        track("in_app_nudge_interacted", { nudge: "return_review", action }),
      ),
    [scope],
  );
  const offeredAt = useSyncExternalStore(
    visit.subscribe,
    visit.snapshot,
    visit.snapshot,
  );

  useEffect(() => {
    const update = () => {
      if (document.hidden) {
        redirected.current = false;
        visit.close();
        return;
      }
      // A setup link may consume its query string before the profile arrives.
      if (!plainHome || window.location.hash) redirected.current = true;
      const route =
        pathname === "/accounts/transactions/review"
          ? "review"
          : redirected.current
            ? "other"
            : "home";
      visit.open(route);
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [visit, pathname, plainHome]);

  return (
    <VisitContext.Provider value={{ visit, offeredAt }}>
      {children}
    </VisitContext.Provider>
  );
}
