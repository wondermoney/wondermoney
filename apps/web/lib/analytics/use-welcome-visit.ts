import type { WelcomeCampaign } from "@wondermoney/shared/analytics";
import posthog from "posthog-js";
import { useEffect, useRef } from "react";

import { routing } from "@/i18n/routing";
import api from "@/lib/api/api";
import type { ServiceAnalytics } from "@/lib/api/service-analytics/useServiceAnalytics";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

import { getAnalyticsConsent, subscribeToTelemetryChoices } from "./consent";
import { isEmailLink } from "./email-campaign";
import { track } from "./track";

// Only the two exact localized actions. No extra/duplicate parameters, nested
// login next, fragments, optional email shortcuts or other account pages.
function welcomeAction(): WelcomeCampaign | undefined {
  const { pathname, search, hash } = window.location;
  const params = new URLSearchParams(search);
  if (hash || params.size !== 3 || !isEmailLink(params)) return;
  const campaign = params.get("utm_campaign");
  const locale = pathname.split("/")[1];
  if (!routing.locales.includes(locale)) return;
  if (campaign === "welcome_setup" && pathname === `/${locale}/accounts`)
    return campaign;
  if (campaign === "welcome_home" && pathname === `/${locale}`) return campaign;
}

type Visit = {
  campaign: WelcomeCampaign;
  user?: string;
  expires: number;
};

/**
 * EmailLinkVisit strips the UTMs in the next task. Retain only the fixed action
 * for this landing while AnalyticsIdentity resolves, never an address or event.
 * Recheck the current session's own accepted action before calling track.
 */
export function useWelcomeVisit(
  scope: string,
  state: "waiting" | "ready" | "suppressed",
) {
  const visit = useRef<Visit | null | undefined>(undefined);

  useEffect(() => {
    if (visit.current === undefined) {
      const campaign = welcomeAction();
      visit.current = campaign
        ? { campaign, expires: Date.now() + 30_000 }
        : null;
    }
    const pending = visit.current;
    if (!pending) return;
    const controller = new AbortController();
    const discard = () => {
      controller.abort();
      visit.current = null;
    };
    if (
      state === "suppressed" ||
      scope === "signed-out" ||
      (pending.user && pending.user !== scope) ||
      getAnalyticsConsent() !== "granted" ||
      !isAnalyticsEnabled() ||
      Date.now() >= pending.expires
    ) {
      discard();
      return;
    }
    if (scope !== "pending") pending.user = scope;
    const unsubscribe = subscribeToTelemetryChoices(() => {
      if (getAnalyticsConsent() !== "granted") discard();
    });
    const timer = setTimeout(discard, pending.expires - Date.now());
    if (
      state === "ready" &&
      pending.user &&
      document.visibilityState === "visible"
    ) {
      const { signal } = controller;
      void api
        .get<ServiceAnalytics & { welcomeCampaign?: WelcomeCampaign }>(
          "/v1/user/me/service-analytics?include=welcome",
          { signal },
        )
        .then(({ data }) => {
          if (signal.aborted) return;
          discard();
          if (
            data.enabled &&
            data.available &&
            data.distinctId === scope &&
            data.welcomeCampaign === pending.campaign &&
            posthog.get_distinct_id() === scope &&
            Date.now() < pending.expires &&
            document.visibilityState === "visible" &&
            getAnalyticsConsent() === "granted"
          )
            track("email_link_opened", { campaign: pending.campaign });
        })
        .catch(() => {
          // A missing account answer must never be replayed.
          if (!signal.aborted) discard();
        });
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
      unsubscribe();
    };
  }, [scope, state]);
}
