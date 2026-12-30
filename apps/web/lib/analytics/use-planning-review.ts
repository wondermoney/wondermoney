import {
  type PlanningNudge,
  planningReview,
} from "@wondermoney/shared/analytics";
import { useLayoutEffect, useRef, useState } from "react";

import { track } from "./track";

export function usePlanningReview(
  nudge: PlanningNudge,
  eligible: boolean,
  editing: boolean,
) {
  const card = useRef<HTMLDivElement>(null);
  const [review] = useState(() => planningReview(nudge, track));

  useLayoutEffect(() => {
    if (!eligible) return;
    return review.attach();
  }, [eligible, review]);

  useLayoutEffect(() => {
    const element = card.current;
    if (
      !eligible ||
      editing ||
      !element ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    let visible = false;
    let observing = true;
    function show() {
      if (observing && visible && !document.hidden) review.show();
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting && entry.intersectionRatio > 0;
        show();
      },
      { threshold: 0.01 },
    );
    observer.observe(element);
    document.addEventListener("visibilitychange", show);
    return () => {
      observing = false;
      observer.disconnect();
      document.removeEventListener("visibilitychange", show);
    };
  }, [editing, eligible, review]);

  return { card, review };
}
