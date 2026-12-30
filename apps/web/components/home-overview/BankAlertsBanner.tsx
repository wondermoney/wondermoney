"use client";

import { Landmark, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/Alert";
import { Link } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import useBankingAlerts, {
  type BankingAlert,
} from "@/lib/api/banking/useBankingAlerts";
import { enableBankingSetupDocsUrl } from "@/lib/docs-links";
import { formatShortDateForLocale } from "@/lib/utils/formatDate";
import { useLocalStorageItem } from "@/lib/utils/useLocalStorageItem";

import {
  BANK_ALERTS_DISMISSED_KEY,
  nextDismissedBankAlertIds,
  parseDismissedBankAlertIds,
  pickVisibleBankAlerts,
} from "./bank-alerts";

function useAlertMessage() {
  const t = useTranslations("homeOverview.bank-alerts");
  const locale = useLocale();

  return (alert: BankingAlert) => {
    const bank = alert.institutionName?.trim() || t("unknown-bank");
    switch (alert.kind) {
      case "consent_expiring":
        if (alert.daysUntilExpiry == null) return t("consent-expiring-no-days", { bank });
        return t("consent-expiring", {
          bank,
          days: Math.max(0, alert.daysUntilExpiry),
        });
      case "consent_revoked":
        return t("consent-revoked", { bank });
      case "access_ended":
        return alert.expiresAt
          ? t("access-ended", {
              bank,
              // The date ends its sentence, and Portuguese short months end in a dot.
              date: formatShortDateForLocale(alert.expiresAt, locale).replace(/\.$/, ""),
            })
          : t("access-ended-no-date", { bank });
      case "sync_failing":
      default: {
        const date = alert.failingSince
          ? formatShortDateForLocale(alert.failingSince, locale)
          : null;
        if (alert.action === "fix-provider-application") {
          return date !== null
            ? t("sync-failing-at-provider", { bank, date })
            : t("sync-failing-at-provider-no-date", { bank });
        }
        if (alert.reason === "bank-not-responding") {
          return date !== null
            ? t("bank-not-responding", { bank, date })
            : t("bank-not-responding-no-date", { bank });
        }
        return date !== null
          ? t("sync-failing", { bank, date })
          : t("sync-failing-no-date", { bank });
      }
    }
  };
}

/**
 * One calm banner for the bank connections that need attention: the most
 * urgent alert in words, a count of the rest, a way to reconnect (when Enable
 * Banking refuses the application, the bank provider settings first, then
 * reconnect and the setup guide) and a way to dismiss. Dismissing hides every
 * alert it covers, by id, so the next stage of the same connection (a new id)
 * shows again. Renders nothing while loading, on error, or with nothing to say.
 */
export function BankAlertsBanner() {
  const t = useTranslations("homeOverview.bank-alerts");
  const locale = useLocale();
  const message = useAlertMessage();
  const { data, isError } = useBankingAlerts();
  const storedRaw = useLocalStorageItem(BANK_ALERTS_DISMISSED_KEY);
  // Same-tab writes fire no `storage` event, and blocked storage keeps
  // nothing: this keeps a dismissal in effect for the rest of the visit.
  const [dismissedThisVisit, setDismissedThisVisit] = useState<string[]>([]);

  const storedIds = useMemo(
    () => parseDismissedBankAlertIds(storedRaw),
    [storedRaw],
  );
  const alerts = isError ? undefined : data?.alerts;
  const visible = useMemo(
    () =>
      pickVisibleBankAlerts(
        alerts ?? [],
        new Set([...storedIds, ...dismissedThisVisit]),
      ),
    [alerts, storedIds, dismissedThisVisit],
  );

  const [first, ...rest] = visible;
  useTrackNudgeShown("bank_alert_banner", Boolean(first));
  if (!first) return null;

  const trackClick = () =>
    track("in_app_nudge_interacted", {
      action: "clicked",
      nudge: "bank_alert_banner",
    });

  const dismiss = () => {
    track("in_app_nudge_interacted", {
      action: "dismissed",
      nudge: "bank_alert_banner",
    });
    const ids = visible.map((alert) => alert.id);
    setDismissedThisVisit((previous) => [...previous, ...ids]);
    try {
      window.localStorage.setItem(
        BANK_ALERTS_DISMISSED_KEY,
        JSON.stringify(
          nextDismissedBankAlertIds(
            storedIds,
            ids,
            (alerts ?? []).map((alert) => alert.id),
          ),
        ),
      );
    } catch {
      // Blocked storage: the dismissal still holds for this visit.
    }
  };

  return (
    <Alert
      role="status"
      aria-label={t("label")}
      className="pr-14"
    >
      <Landmark className="size-4" aria-hidden="true" />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {message(first)}
          {rest.length > 0 ? (
            <span className="text-muted-foreground">
              {" "}
              {t("more", { count: rest.length })}
            </span>
          ) : null}
        </span>
        {first.action === "fix-provider-application" ? (
          <>
            <Link
              href="/settings?tab=bank-provider"
              onClick={trackClick}
              className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
            >
              {t("open-bank-provider")}
            </Link>
            {/* A new key serves only new links: after one, each bank is reconnected. */}
            <Link
              href="/settings?tab=connections"
              onClick={trackClick}
              className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
            >
              {t("reconnect")}
            </Link>
            <a
              href={enableBankingSetupDocsUrl(locale)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={trackClick}
              className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
            >
              {t("setup-guide")}
            </a>
          </>
        ) : (
          <Link
            href="/settings?tab=connections"
            onClick={trackClick}
            className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
          >
            {t("reconnect")}
          </Link>
        )}
      </AlertDescription>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("dismiss")}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute top-1 right-1 inline-flex size-11 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </Alert>
  );
}
