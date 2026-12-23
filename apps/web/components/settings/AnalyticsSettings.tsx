"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Heading, Text } from "@/components/ui/Typography";
import {
  type AnalyticsConsent,
  clearUnsaved,
  markUnsaved,
  setAnalyticsConsent,
  setCrashReportsConsent,
  setGoogleTagsConsent,
  type TelemetrySwitch,
  useAnalyticsConsent,
  useCrashReportsConsent,
  useGoogleTagsConsent,
} from "@/lib/analytics/consent";
import { useTelemetryHold } from "@/lib/analytics/telemetry-hold";
import {
  type ServiceAnalyticsUpdate,
  useServiceAnalytics,
  useUpdateServiceAnalytics,
} from "@/lib/api/service-analytics/useServiceAnalytics";
import { instanceConfig } from "@/lib/instance";
import { cn } from "@/lib/utils";
import {
  isAnalyticsEnabled,
  isGtmEnabled,
} from "@/lib/utils/analytics-enabled";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

type Choice = Exclude<AnalyticsConsent, null>;

/**
 * Settings › Privacy: usage analytics and crash reports, both on until the person turns them off,
 * and Google Tag Manager, off until they turn it on. The first two are saved on the account
 * (`PUT /v1/user/me/service-analytics`), so they follow the person to every browser and the mobile
 * app, and in this browser at once (`lib/analytics/consent.ts`), so nothing more is sent while the
 * save is on its way. A failed save of "off" keeps it off here and shows the error; a failed "on"
 * goes back to off. The shared demo account cannot save, so its switches are this browser's only.
 * Google Tag Manager is a choice for this browser only. Each switch shows only
 * where it does something: analytics on a server that records service events or a build with
 * PostHog, crash reports with a Sentry DSN, Google Tag Manager with a container.
 */
export default function AnalyticsSettings() {
  const t = useTranslations("analyticsSettings");
  const preferences = useServiceAnalytics();
  const update = useUpdateServiceAnalytics();
  const analytics = useAnalyticsConsent();
  const crashReports = useCrashReportsConsent();
  const googleTags = useGoogleTagsConsent();
  const demo = useTelemetryHold()?.demo ?? false;

  const showsAnalytics =
    isAnalyticsEnabled() || preferences.data?.available === true;
  const showsCrashReports =
    SENTRY_CLIENT_ENABLED && Boolean(instanceConfig.sentryDsn);
  const showsGoogleTags = isGtmEnabled();
  if (
    !preferences.isPending &&
    !preferences.isError &&
    !showsAnalytics &&
    !showsCrashReports &&
    !showsGoogleTags
  )
    return null;

  // Google Tag Manager's tags cannot be unloaded once they ran: a reload drops them.
  const unloadGoogleTags = () => {
    if (googleTags === "granted") window.location.reload();
  };

  const saveOnAccount = (
    which: TelemetrySwitch,
    next: boolean,
    setLocal: (value: Choice) => void,
    body: ServiceAnalyticsUpdate,
    onSettled?: () => void,
  ) => {
    setLocal(next ? "granted" : "denied");
    if (demo) {
      onSettled?.();
      return;
    }
    if (!next) markUnsaved(which);
    update.mutate(body, {
      onSuccess: () => clearUnsaved(which),
      // Off stays off here whatever happened to the save; a failed "on" goes back.
      onError: () => {
        if (next) setLocal("denied");
      },
      onSettled,
    });
  };

  return (
    <div className="grid max-w-7xl grid-cols-1 gap-x-8 gap-y-10 py-10 md:grid-cols-3">
      <div>
        <Heading variant="h2">{t("title")}</Heading>
        <Text variant="lead" className="mt-1 text-sm">
          {t("description")}
        </Text>
      </div>

      <div className="bg-card divide-border divide-y rounded p-4 md:col-span-2">
        {preferences.isPending ? (
          <div
            className="flex items-center justify-between gap-5"
            aria-busy="true"
          >
            <div className="space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-64" />
            </div>
            <Skeleton className="h-6 w-11 rounded-full" />
          </div>
        ) : preferences.isError ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <Text className="text-destructive-text text-sm">
              {t("loadError")}
            </Text>
            <Button
              className="min-h-11 px-2"
              variant="link"
              onClick={() => preferences.refetch()}
            >
              {t("retry")}
            </Button>
          </div>
        ) : (
          <>
            {showsAnalytics ? (
              <SwitchRow
                id="analytics-enabled"
                label={t("analyticsLabel")}
                hint={t("analyticsHint")}
                checked={analytics === "granted"}
                disabled={update.isPending}
                onCheckedChange={(next) =>
                  saveOnAccount(
                    "analytics",
                    next,
                    setAnalyticsConsent,
                    { enabled: next },
                    next ? undefined : unloadGoogleTags,
                  )
                }
              />
            ) : null}
            {showsCrashReports ? (
              <SwitchRow
                id="crash-reports-enabled"
                label={t("crashReportsLabel")}
                hint={t("crashReportsHint")}
                checked={crashReports === "granted"}
                disabled={update.isPending}
                onCheckedChange={(next) =>
                  saveOnAccount("crashReports", next, setCrashReportsConsent, {
                    crashReportsEnabled: next,
                  })
                }
              />
            ) : null}
            {showsGoogleTags ? (
              <SwitchRow
                id="google-tags-enabled"
                label={t("googleTagsLabel")}
                hint={t(
                  analytics === "granted"
                    ? "googleTagsHint"
                    : "googleTagsNeedsAnalytics",
                )}
                checked={googleTags === "granted"}
                disabled={analytics !== "granted"}
                onCheckedChange={(next) => {
                  setGoogleTagsConsent(next ? "granted" : "denied");
                  if (!next) window.location.reload();
                }}
              />
            ) : null}

            <div className="pt-3" aria-live="polite">
              {update.isPending ? (
                <Text className="text-muted-foreground text-xs">
                  {t("saving")}
                </Text>
              ) : null}
              {update.isSuccess ? (
                <Text className="text-muted-foreground text-xs">
                  {t("saved")}
                </Text>
              ) : null}
              {update.isError ? (
                <div
                  className="flex flex-wrap items-center gap-3"
                  role="alert"
                >
                  <Text className="text-destructive-text text-xs">
                    {t("saveError")}
                  </Text>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SwitchRow(props: {
  checked: boolean;
  disabled: boolean;
  hint: string;
  id: string;
  label: string;
  onCheckedChange: (next: boolean) => void;
}) {
  const descriptionId = `${props.id}-description`;
  return (
    <section
      aria-labelledby={`${props.id}-title`}
      className="py-3 first:pt-0"
    >
      <div className="flex items-start justify-between gap-5">
        <div className="min-w-0 space-y-2">
          <h3
            id={`${props.id}-title`}
            className="text-foreground text-sm font-semibold"
          >
            {props.label}
          </h3>
          <Text
            id={descriptionId}
            className="text-muted-foreground block text-sm"
          >
            {props.hint}
          </Text>
        </div>

        <Label
          htmlFor={props.id}
          className={cn(
            "flex min-h-11 min-w-11 shrink-0 items-center justify-end",
            props.disabled ? "cursor-not-allowed" : "cursor-pointer",
          )}
        >
          <Switch
            id={props.id}
            checked={props.checked}
            disabled={props.disabled}
            aria-label={props.label}
            aria-describedby={descriptionId}
            onCheckedChange={props.onCheckedChange}
          />
        </Label>
      </div>
    </section>
  );
}
