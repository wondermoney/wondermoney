import { useCallback, useRef } from "react";

import { track } from "./track";

type SetupNudge = "bank_app_inactive_notice" | "bank_setup_help" | "waiting_bank_key_card" | "empty_account_actions";

/** Observe the actual notice, including when the wizard moves to another document.
 * The display token stays local. Covering a card or scrolling away does not reset it. */
export function useSetupImpression(
  nudge: SetupNudge,
  display: unknown,
  enabled = true,
  onShown?: () => void,
) {
  const seen = useRef<unknown>(null);
  return useCallback((node: HTMLElement | null) => {
    if (!node || !enabled || !display || seen.current === display) return;
    const doc = node.ownerDocument;
    const Observer = doc.defaultView?.IntersectionObserver;
    if (!Observer) return;
    let active = true;
    let visible = false;
    function show() {
      if (!active || !visible || doc.hidden || seen.current === display) return;
      seen.current = display;
      onShown?.();
      track("in_app_nudge_interacted", { action: "shown", nudge });
    }
    const observer = new Observer(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio > 0;
      show();
    });
    observer.observe(node);
    doc.addEventListener("visibilitychange", show);
    return () => {
      active = false;
      observer.disconnect();
      doc.removeEventListener("visibilitychange", show);
    };
  }, [display, enabled, nudge, onShown]);
}
