"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { pageColumn } from "@/components/layout/page-column";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import { useSignupMode } from "@/lib/api/instance/useInstance";
import { useIsDemoProfile } from "@/lib/api/user/useProfile";
import { useSignOut } from "@/lib/auth/useSignOut";
import { getDocsLink } from "@/lib/docs-links";

const linkClass =
  "ring-offset-background focus-visible:ring-ring inline-flex min-h-11 items-center rounded-md font-medium underline underline-offset-4 hover:decoration-2 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden disabled:opacity-50 lg:min-h-0";

/**
 * On every signed-in screen while the account is the shared read-only demo
 * (`profile.demo`): what the data is, and the two ways to keep going with your
 * own, signing up here (only when this server's sign-up is open) or hosting
 * your own. Not dismissible: every write is refused for as long as it applies.
 */
export default function DemoBanner({
  compact = false,
}: { compact?: boolean } = {}) {
  const t = useTranslations("demo");
  const locale = useLocale();
  const isDemo = useIsDemoProfile();
  const signupMode = useSignupMode();
  const signOut = useSignOut();
  const [leaving, setLeaving] = useState(false);

  // AppShell mounts the non-compact banner whenever `isDemo` is true (TopBar also mounts
  // `compact`), so emit `shown` only on the non-compact instance to avoid double-counting.
  useTrackNudgeShown("demo_banner", isDemo && !compact);

  if (!isDemo) return null;

  // The auth pages send a signed-in visitor back to the app, so the demo
  // session ends before sign-up opens.
  const signUp = async () => {
    track("in_app_nudge_interacted", { action: "clicked", nudge: "demo_banner" });
    setLeaving(true);
    await signOut("/auth/signup?from_demo=1");
  };

  const actions = (
    <div className="flex flex-wrap items-center gap-x-4">
      {signupMode === "open" ? (
        <button
          type="button"
          className={linkClass}
          disabled={leaving}
          aria-busy={leaving || undefined}
          onClick={() => void signUp()}
        >
          {t("banner-sign-up")}
        </button>
      ) : null}
      <a
        href={getDocsLink("selfHosting", locale)}
        target="_blank"
        rel="noreferrer"
        className={linkClass}
        onClick={() =>
          track("in_app_nudge_interacted", {
            action: "clicked",
            nudge: "demo_banner",
          })
        }
      >
        {t("banner-self-host")}
      </a>
    </div>
  );

  if (compact) {
    return (
      <Popover>
        <PopoverTrigger
          aria-label={t("banner-label")}
          className="focus-visible:ring-ring inline-flex h-11 min-w-11 shrink-0 items-center rounded-md focus-visible:ring-2 focus-visible:outline-hidden"
        >
          <span className="border-border text-muted-foreground rounded-sm border px-1.5 py-0.5 text-xs font-medium">
            {t("badge")}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex flex-col gap-2 text-sm">
          <p>{t("banner-message")}</p>
          {actions}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <section
      aria-label={t("banner-label")}
      className="border-info-text/50 text-info-text hidden border-b py-2 text-sm lg:block"
    >
      <div className={`${pageColumn} flex flex-wrap items-center gap-x-4 gap-y-1`}>
        <p className="leading-6">{t("banner-message")}</p>
        {actions}
      </div>
    </section>
  );
}
