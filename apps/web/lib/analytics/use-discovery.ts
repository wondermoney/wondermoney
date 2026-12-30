"use client";

import type {
  AnalyticsEventProperties,
  AnalyticsInAppNudgeAction,
} from "@wondermoney/shared/analytics";
import { useCallback, useLayoutEffect, useRef } from "react";

import useProfile from "@/lib/api/user/useProfile";
import { useUser } from "@/lib/auth/user-context";

import { track } from "./track";

export type TourFeature = NonNullable<
  AnalyticsEventProperties<"in_app_nudge_interacted">["feature"]
>;
type Offer = TourFeature | "ai_connections" | "mobile_companion";

/** One impression per card mount or tour opening, even across refetches or a layout switch. */
export function useDiscovery(offer: Offer, open = true) {
  const user = useUser()?.id;
  const profile = useProfile({ fetch: false });
  const ready = profile.isSuccess && profile.data.demo === false;
  const scope = profile.data?.reviewScope;
  const display = useRef<{
    user: string;
    scope?: string;
    shown: boolean;
    ended: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    // Invalidate even a pending dismissal callback captured by the previous account.
    const current = display.current;
    if (!open) display.current = null;
    else if (
      current &&
      (!ready || current.user !== user || current.scope !== scope)
    )
      current.ended = true;
  }, [open, ready, scope, user]);

  const record = useCallback(
    (action: AnalyticsInAppNudgeAction) => {
      const current = display.current;
      if (
        !current ||
        current.ended ||
        current.user !== user ||
        current.scope !== scope ||
        !ready ||
        document.hidden
      )
        return;
      const props =
        offer === "mobile_companion" || offer === "ai_connections"
          ? ({ nudge: offer } as const)
          : { nudge: "page_tour" as const, feature: offer };
      // A press can beat the observer's first callback.
      if (!current.shown) {
        current.shown = true;
        track("in_app_nudge_interacted", { ...props, action: "shown" });
      }
      if (action === "shown") return;
      if (action !== "clicked") current.ended = true;
      track("in_app_nudge_interacted", { ...props, action });
    },
    [offer, ready, scope, user],
  );

  const observe = useCallback(
    (node: HTMLElement | null) => {
      if (!node || !open || !ready || !user) return;
      display.current ??= { user, scope, shown: false, ended: false };
      if (typeof IntersectionObserver === "undefined") return;
      let active = true;
      let visible = false;
      function show() {
        if (active && visible) record("shown");
      }
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        show();
      });
      observer.observe(node);
      document.addEventListener("visibilitychange", show);
      return () => {
        active = false;
        observer.disconnect();
        document.removeEventListener("visibilitychange", show);
      };
    },
    [open, ready, record, scope, user],
  );
  return { observe, record };
}
