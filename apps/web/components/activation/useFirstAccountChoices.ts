import {
  firstAccountExposure,
  type FirstAccountOffer,
} from "@wondermoney/shared/analytics";
import { useEffect, useRef, useState } from "react";

import { track } from "@/lib/analytics/track";
import useHousehold from "@/lib/api/household/useHousehold";
import useProfile from "@/lib/api/user/useProfile";
import { findMe } from "@/lib/household/permissions";

export function useConfirmedWriter() {
  // The card optimistically allows writes while access is unknown. Observe the
  // same queries without fetching, and wait for confirmation before measuring.
  const household = useHousehold({ enabled: false });
  const profile = useProfile({ fetch: false });
  const role = household.isSuccess && findMe(household.data, null)?.role;
  return (
    profile.isSuccess &&
    profile.data.demo === false &&
    (role === "owner" || role === "admin" || role === "member")
  );
}

export function useFirstAccountChoices(
  offer: FirstAccountOffer,
  visible: boolean,
  ready: boolean,
) {
  const section = useRef<HTMLElement>(null);
  const [exposure] = useState(() => firstAccountExposure(track));
  const eligible = visible && ready;

  useEffect(() => {
    if (!visible) exposure.leave();
    const card = section.current;
    if (!eligible || !card || typeof IntersectionObserver === "undefined") return;
    let inView = false;
    let observing = true;
    function show() {
      if (observing && inView && !document.hidden) exposure.show(offer);
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      show();
    });
    observer.observe(card);
    document.addEventListener("visibilitychange", show);
    return () => {
      // A callback queued before a dialog opened can arrive after disconnect.
      observing = false;
      observer.disconnect();
      document.removeEventListener("visibilitychange", show);
    };
  }, [eligible, exposure, offer, visible]);

  function select(action: string) {
    if (eligible && !document.hidden) exposure.select(offer, action);
  }
  return { section, select };
}
