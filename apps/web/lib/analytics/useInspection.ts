import { type Inspection, inspectionExposure } from "@wondermoney/shared/analytics";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";

import { track } from "./track";
import { useInspectionScope } from "./useInspectionScope";

function focused() {
  return !document.hidden && document.hasFocus();
}

function observe(node: HTMLElement, visible: () => void) {
  if (typeof IntersectionObserver === "undefined") return;
  let active = true;
  const observer = new IntersectionObserver((entries) => {
    const entry = entries.at(-1);
    if (
      active && focused() && node.isConnected && entry?.isIntersecting &&
      entry.intersectionRatio > 0 &&
      !node.closest('[aria-hidden="true"], [inert], [data-state="closed"]')
    ) visible();
  });
  const check = () => {
    observer.unobserve(node);
    if (focused()) observer.observe(node);
  };
  check();
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    active = false;
    observer.disconnect();
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
  };
}

/** The offer is keyed by its forecast revision or scoped change in the caller. */
export function useInspection(nudge: Inspection, eligible: boolean, expiresAt?: number) {
  const scope = useInspectionScope();
  const exposure = useMemo(
    () => scope && eligible ? inspectionExposure(nudge, track, expiresAt) : null,
    [scope, eligible, nudge, expiresAt],
  );
  const [inspect, setInspect] = useState<() => void>();
  useLayoutEffect(() => {
    if (!exposure) return;
    const blur = () => { if (!focused()) exposure.close(); };
    window.addEventListener("blur", exposure.close);
    document.addEventListener("visibilitychange", blur);
    return () => {
      exposure.close();
      window.removeEventListener("blur", exposure.close);
      document.removeEventListener("visibilitychange", blur);
    };
  }, [exposure]);

  const offer = useCallback((node: HTMLDivElement | null) => {
    if (node && exposure) return observe(node, exposure.show);
  }, [exposure]);
  const detail = useCallback((node: HTMLElement | null) => {
    if (node && inspect) return observe(node, inspect);
  }, [inspect]);
  return {
    offer,
    detail,
    request() {
      const verify = focused() && exposure?.request();
      if (verify) setInspect(() => verify);
    },
    close: exposure?.close,
    dismiss() {
      if (focused()) exposure?.dismiss();
    },
  };
}
