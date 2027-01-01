"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useRef } from "react";

import { Link } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { useSetupImpression } from "@/lib/analytics/use-setup-impression";
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import useProfile from "@/lib/api/user/useProfile";
import { enableBankingSetupDocsUrl } from "@/lib/docs-links";

/**
 * Whether Enable Banking refused a bank list or a new bank link because the
 * household's application is not active, or not activated yet
 * (`enable_banking_application_not_activated`).
 */
export function isBankApplicationInactiveError(error: unknown): boolean {
  return (
    getApiErrorCode(error) === API_ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_ACTIVATED
  );
}

/** Whether Enable Banking refused them because of the key itself (`enable_banking_credential_refused`). */
export function isBankKeyRefusedError(error: unknown): boolean {
  return getApiErrorCode(error) === API_ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED;
}

/**
 * Says why no bank can be connected: Enable Banking does not accept the
 * application, or its key (`keyRefused`, which the inactive-application nudge
 * event leaves out). Links to the bank provider settings, where a new key is added,
 * and to the setup guide. Onboarding leaves the settings link out: Settings is
 * guarded there and would send the person back to the first step.
 */
export default function BankApplicationInactiveNotice({
  visible,
  keyRefused = false,
  settingsLink = true,
}: {
  visible: boolean;
  keyRefused?: boolean;
  settingsLink?: boolean;
}) {
  const t = useTranslations("bankProviderApplicationInactive");
  const locale = useLocale();
  const provider = useConfirmedFeature(features =>
    features.bankSyncProviders?.includes("enable_banking") ?? features.bankSync,
  );
  const profile = useProfile({ fetch: false });
  // Only an eligible writer has this local membership scope. Never include it in events.
  const scope = visible && !keyRefused && provider && profile.isSuccess && profile.data.demo === false
    ? profile.data.reviewScope : undefined;
  const shown = useRef<string | undefined>(undefined);
  const onShown = useCallback(() => { shown.current = scope; }, [scope]);
  const nudge = "bank_app_inactive_notice";
  const impression = useSetupImpression(nudge, true, !!scope, onShown);
  function click(choice: "guide" | "settings") {
    if (scope && shown.current === scope && !document.hidden) {
      track("in_app_nudge_interacted", { nudge, action: "clicked", choice });
    }
  }

  return (
    <div
      ref={impression}
      role="alert"
      className="border-border flex flex-col items-start gap-2 rounded-lg border p-4 text-sm"
    >
      <p className="text-foreground">{t(keyRefused ? "bodyKeyRefused" : "body")}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {settingsLink ? (
          <Link
            href="/settings?tab=bank-provider"
            onClick={() => click("settings")}
            className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
          >
            {t("settings")}
          </Link>
        ) : null}
        <a
          href={enableBankingSetupDocsUrl(locale)}
          onClick={() => click("guide")}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
        >
          {t("guide")}
        </a>
      </div>
    </div>
  );
}
