"use client";

import {
  ReturnVisit,
  VISIT_KEY,
  type WeeklyReview,
} from "@wondermoney/shared/return-visit";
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
import useHousehold from "@/lib/api/household/useHousehold";
import useProfile from "@/lib/api/user/useProfile";
import { findMe } from "@/lib/household/permissions";

const VisitContext = createContext<{
  visit: ReturnVisit;
  weekly: WeeklyReview;
  promoted: boolean;
  offeredAt: number | null;
} | null>(null);
export const useReturnVisit = () => useContext(VisitContext);

// Keep the existing visit key. Also distinguish different API instances behind the same web origin.
const storageKey = (key: string) =>
  key === VISIT_KEY ? key : `${process.env.NEXT_PUBLIC_API_URL ?? ""}/${key}`;
const storage = {
  getItem: (key: string) => localStorage.getItem(storageKey(key)),
  setItem: (key: string, value: string) =>
    localStorage.setItem(storageKey(key), value),
};

/** Count every signed-in route, including visits that never reach Home. */
export function ReturnVisitProvider({ children }: { children: ReactNode }) {
  const profile = useProfile({ fetch: false });
  const scope =
    profile.isSuccess && profile.data.demo === false
      ? profile.data.reviewScope
      : undefined;
  const household = useHousehold({ enabled: false });
  const role = household.isSuccess ? findMe(household.data, null)?.role : null;
  const pathname = usePathname();
  const params = useSearchParams();
  const plainHome = pathname === "/" && !params.size;
  const redirected = useRef(false);
  const visit = useMemo(
    () =>
      new ReturnVisit(storage, scope ?? "", (action) =>
        track("in_app_nudge_interacted", { nudge: "return_review", action }),
        (action) => track("in_app_nudge_interacted", { nudge: "weekly_review", action }),
      ),
    [scope],
  );
  useEffect(() => {
    visit.checkWeeklyRole(role);
    if (params.size) visit.cancelWeekly();
  }, [visit, role, params]);
  const weekly = useSyncExternalStore(
    visit.subscribe,
    visit.weeklySnapshot,
    visit.weeklySnapshot,
  );
  const promoted = useSyncExternalStore(
    visit.subscribe,
    visit.promotedSnapshot,
    visit.promotedSnapshot,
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
    <VisitContext.Provider value={{ visit, offeredAt, weekly, promoted }}>
      {children}
    </VisitContext.Provider>
  );
}
