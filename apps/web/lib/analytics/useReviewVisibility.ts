import { type RefObject, useEffect, useEffectEvent } from "react";

/** Ignore hidden tabs, offscreen cards and callbacks from a previous render. */
export function useReviewVisibility(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean | string,
  onVisible: () => void,
) {
  const visible = useEffectEvent(onVisible);
  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node || typeof IntersectionObserver === "undefined") return;
    let active = true;
    let intersects = false;
    function check() {
      if (active && intersects && !document.hidden) visible();
    }
    const observer = new IntersectionObserver(([entry]) => {
      intersects = entry.isIntersecting && entry.intersectionRatio > 0;
      check();
    }, { threshold: 0.001 });
    observer.observe(node);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      observer.disconnect();
      document.removeEventListener("visibilitychange", check);
    };
  }, [ref, enabled]);
}
