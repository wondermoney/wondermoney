import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

import {
  getAnalyticsConsent,
  useAnalyticsConsent,
} from "@/lib/analytics/consent";
import { getConsentedReferrerClass } from "@/lib/analytics/landing-source";
import { useUser } from "@/lib/auth/user-context";

const changed = "wm:mcp-discovery-ready";
const pending = "wm:mcp-signup";
const referral = (id: string) => `wm:mcp-arrival:${id}`;
const activity = (id: string) => `wm:mcp-days:${id}`;

/** Carry only a consented yes across the sign-up redirect, then bind it to the new account. */
export function rememberAiSignup(fromAssistant: boolean) {
  try {
    if (fromAssistant) sessionStorage.setItem(pending, "1");
    else sessionStorage.removeItem(pending);
  } catch {
    // Sign-up also works with storage blocked.
  }
}

function rememberArrival(id: string) {
  sessionStorage.setItem(referral(id), "1");
  window.dispatchEvent(new Event(changed));
}

export function completeAiSignup(id: string) {
  try {
    const fromAssistant = sessionStorage.getItem(pending);
    sessionStorage.removeItem(pending);
    if (fromAssistant && getAnalyticsConsent() === "granted") {
      rememberArrival(id);
    }
  } catch {
    // No early offer without a known referral.
  }
}

/** Local UI timing only. Keep the last day and a capped count, then only a ready flag. */
export function recordWebDay(id: string, today: string) {
  try {
    // A signed-in arrival can land anywhere before opening Reports.
    if (
      window.location.search &&
      getConsentedReferrerClass(new URLSearchParams(window.location.search)) ===
        "ai_assistant"
    ) {
      rememberArrival(id);
    }
    const key = activity(id);
    const previous = localStorage.getItem(key);
    if (previous === "ready") return;
    const [day, count] = previous?.split("/") ?? [];
    if (day && day >= today) return;
    const next = (Number(count) || 0) + 1;
    localStorage.setItem(key, next >= 5 ? "ready" : `${today}/${next}`);
    if (next >= 5) window.dispatchEvent(new Event(changed));
  } catch {
    // Blocked storage cannot establish five active days.
  }
}

export function useRecordWebDay() {
  const id = useUser()?.id;
  const pathname = usePathname();
  useEffect(() => {
    if (!id) return;
    const visit = () => {
      if (!document.hidden)
        recordWebDay(id, new Date().toISOString().slice(0, 10));
    };
    visit();
    document.addEventListener("visibilitychange", visit);
    return () => document.removeEventListener("visibilitychange", visit);
  }, [id, pathname]);
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useMcpDiscoveryReady() {
  const id = useUser()?.id;
  const consent = useAnalyticsConsent();
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!id) return false;
      try {
        return (
          localStorage.getItem(activity(id)) === "ready" ||
          (consent === "granted" && sessionStorage.getItem(referral(id)) === "1")
        );
      } catch {
        return false;
      }
    },
    () => false,
  );
}
