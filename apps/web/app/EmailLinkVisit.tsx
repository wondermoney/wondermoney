"use client";

import { useEffect } from "react";

import { useAnalyticsConsent } from "@/lib/analytics/consent";
import {
  emailCampaign,
  isEmailLink,
  withoutCampaign,
} from "@/lib/analytics/email-campaign";
import { track } from "@/lib/analytics/track";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

/**
 * `email_link_opened` when the page was opened from a link in an optional email. The campaign then
 * leaves the address, analytics on or off, so a reload or a copied link is not another visit. A
 * signed-out person's link waits inside the sign-in page's `next`, so it is counted once they land
 * on the page. `track` holds the event until the account's own analytics choice is known, and
 * drops it when that is off.
 */
export default function EmailLinkVisit() {
  const consent = useAnalyticsConsent();

  useEffect(() => {
    if (consent === null) return;
    const params = new URLSearchParams(window.location.search);
    if (!isEmailLink(params)) return;
    const campaign = emailCampaign(params);
    if (campaign && consent === "granted" && isAnalyticsEnabled())
      track("email_link_opened", { campaign });
    // Not `window.history.state`: Next takes a write that carries its own state for one of its own and
    // leaves `useSearchParams` as it was, so the next filter written from it would bring this back.
    window.history.replaceState(
      null,
      "",
      withoutCampaign(window.location.href),
    );
  }, [consent]);

  return null;
}
