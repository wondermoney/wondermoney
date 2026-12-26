"use client";

import {
  ANALYTICS_EVENTS,
  analyticsPersonProperties,
} from "@wondermoney/shared/analytics";
import posthog from "posthog-js";
import { useEffect } from "react";

import {
  ANALYTICS_CONSENT_KEY,
  getAnalyticsConsent,
  getGoogleTagsConsent,
  GOOGLE_TAGS_KEY,
  useAnalyticsConsent,
  useGoogleTagsConsent,
} from "@/lib/analytics/consent";
import { POSTHOG_UI_HOST,posthogApiHost } from "@/lib/analytics/posthog-host";
import { notifyAnalyticsReady } from "@/lib/analytics/readiness";
import { scrubEventProperties } from "@/lib/analytics/scrub-properties";
import { webAnalyticsSuperProperties } from "@/lib/analytics/super-properties";
import { useTelemetryHold } from "@/lib/analytics/telemetry-hold";
import { getDocumentNonce } from "@/lib/security/document-nonce";
import {
  getGtmId,
  isAnalyticsEnabled,
  isGtmEnabled,
} from "@/lib/utils/analytics-enabled";
import { env } from "@/lib/utils/env";

const GTM_SCRIPT_ID = "google-tag-manager";

/**
 * Usage analytics start on the first page of a session, with no prompt, unless the person turned
 * them off in Settings › Privacy (`lib/analytics/consent.ts`). Turning them off stops every event
 * and makes the next ones anonymous; Google Tag Manager loads only when turned on there. A
 * signed-in person in a browser with no choice stored yet waits for their account's
 * (`useTelemetryHold`).
 */
export function AnalyticsInit() {
  const consent = useAnalyticsConsent();
  const googleTags = useGoogleTagsConsent();
  const held = useTelemetryHold()?.analytics ?? true;

  useEffect(() => {
    const posthogKey = env.NEXT_PUBLIC_POSTHOG_KEY;
    if (consent === null || (consent === "granted" && held)) return;
    if (consent !== "granted") {
      if (posthog.__loaded) {
        posthog.stopSessionRecording();
        posthog.opt_out_capturing();
        posthog.reset();
      }
      return;
    }
    if (!isAnalyticsEnabled() || !posthogKey) return;

    if (!posthog.__loaded) {
      posthog.init(posthogKey, {
        api_host: posthogApiHost(window.location.hostname),
        ui_host: POSTHOG_UI_HOST,
        capture_pageview: false,
        capture_pageleave: false,
        autocapture: false,
        disable_session_recording: true,
        disable_surveys: true,
        // posthog-js would add the address's `utm_*` and ad click parameters, whatever they say,
        // to every event of the page. The one campaign counted is `email_link_opened`'s.
        save_campaign_params: false,
        // A person is identified only by their account's distinct id, and only while analytics
        // are on (AnalyticsIdentity, `lib/analytics/identity.ts`); events before that, and
        // everyone else's, stay anonymous.
        person_profiles: "identified_only",
        // Ignore identity and traits persisted by earlier app versions; the identity is set
        // again on every load from the session.
        persistence: "memory",
        // The choice is re-read per event, and no event leaves with an identifier, an email
        // or a whole object in it (`lib/analytics/scrub-properties.ts`). No person
        // properties either: posthog-js would set the first page's address and referrer
        // on the person, and the person is only ever the account's id. The one exception is
        // what the event catalogue declares an event sets on the person, copied from that
        // event's own checked properties (`analyticsPersonProperties`): today the onboarding
        // goals. PostHog applies it only to an identified person. Every event carries
        // `app`, `surface` and `environment` (`lib/analytics/super-properties.ts`), set here
        // rather than registered, so a reset or an opt-out cannot lose them.
        before_send: (event) => {
          if (!event || getAnalyticsConsent() !== "granted") return null;
          event.properties = {
            ...scrubEventProperties(event.properties),
            ...webAnalyticsSuperProperties(),
          };
          delete event.$set;
          delete event.$set_once;
          const person = analyticsPersonProperties(
            ANALYTICS_EVENTS,
            event.event,
            event.properties,
          );
          if (person) event.$set = person;
          return event;
        },
      });
    }
    posthog.opt_in_capturing({ captureEventName: false });
    notifyAnalyticsReady();
  }, [consent, held]);

  useEffect(() => {
    const gtmId = getGtmId();
    if (googleTags !== "granted" || !isGtmEnabled() || !gtmId) return;
    const script = document.createElement("script");
    script.id = GTM_SCRIPT_ID;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`;
    // Google's setup for a nonce-based Content-Security-Policy: the container script carries the
    // page's nonce, which Tag Manager gives the Custom HTML tags it injects
    // (lib/security/content-security-policy.ts).
    const nonce = getDocumentNonce();
    if (nonce) script.setAttribute("nonce", nonce);
    window.dataLayer = window.dataLayer ?? [];
    window.dataLayer.push({ event: "gtm.js", "gtm.start": Date.now() });
    document.head.append(script);
    // A tag already executed by GTM cannot be unloaded by removing its script.
    // Turned off in another tab, it must also unload this tab's tags.
    const onStorage = (event: StorageEvent) => {
      if (
        (event.key === ANALYTICS_CONSENT_KEY ||
          event.key === GOOGLE_TAGS_KEY ||
          event.key === null) &&
        getGoogleTagsConsent() !== "granted"
      )
        window.location.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      script.remove();
      window.removeEventListener("storage", onStorage);
    };
  }, [googleTags]);

  return null;
}
