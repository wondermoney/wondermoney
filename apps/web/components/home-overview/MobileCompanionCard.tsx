"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import { useMobileCompanion } from "@/lib/api/user/useMobileCompanion";
import { useIsDemoProfile } from "@/lib/api/user/useProfile";
import type { MobileStoreLinks } from "@/lib/mobile-app/store-links";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

const DISMISS_MS = 90 * 24 * 60 * 60 * 1000;
const linkClass =
  "text-primary inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline";

function trackClick() {
  track("in_app_nudge_interacted", {
    nudge: "mobile_companion",
    action: "clicked",
  });
}

export function MobileCompanionCard({ stores }: { stores: MobileStoreLinks }) {
  const t = useTranslations();
  const isDemo = useIsDemoProfile({ fetch: false });
  const { isDismissed, dismiss } = useDismissibleActivation(
    "mobile-companion",
    DISMISS_MS,
  );
  const visible = useMobileCompanion(!isDemo && !isDismissed);
  useTrackNudgeShown("mobile_companion", visible);
  if (!visible) return null;

  return (
    <aside
      aria-label={t("homeOverview.mobileCompanion.title")}
      className="border-border bg-card rounded-lg border p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">
            {t("homeOverview.mobileCompanion.title")}
          </p>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("homeOverview.mobileCompanion.alerts")}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mt-2 -mr-2 size-11 shrink-0"
          aria-label={t("homeOverview.mobileCompanion.dismiss")}
          onClick={() => {
            track("in_app_nudge_interacted", {
              nudge: "mobile_companion",
              action: "dismissed",
            });
            dismiss();
          }}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="mt-1 -mb-2 flex flex-wrap gap-x-4">
        <Link
          href={stores.appStore}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
          onClick={trackClick}
        >
          {t("homeOverview.mobileCompanion.appStore")}
        </Link>
        <Link
          href={stores.googlePlay}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
          onClick={trackClick}
        >
          {t("homeOverview.mobileCompanion.googlePlay")}
        </Link>
        <Link
          href="/settings?tab=security#mobile-pairing"
          className={linkClass}
          onClick={trackClick}
        >
          {t("mobile-pairing-title")}
        </Link>
      </div>
    </aside>
  );
}
