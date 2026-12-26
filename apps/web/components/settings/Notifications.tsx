"use client";

import { BellOff, Circle, CircleCheck, CirclePause } from "lucide-react";
import { useTranslations } from "next-intl";

import { SettingsSection } from "@/components/settings/SettingsSection";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/Typography";
import type { UpdateEmailNotificationPreferencesInput } from "@/lib/api/email-notification-preferences/types";
import useEmailNotificationPreferences from "@/lib/api/email-notification-preferences/useEmailNotificationPreferences";
import useUpdateEmailNotificationPreferences from "@/lib/api/email-notification-preferences/useUpdateEmailNotificationPreferences";
import { cn } from "@/lib/utils";

import {
  buildNotificationPreferencePatch,
  getNotificationPreferenceViewState,
  type NotificationPreference,
  type NotificationPreferencePauseReason,
  type NotificationStream,
} from "./notification-preference-state";

const streamConfig = {
  budgetAlerts: {
    titleKey: "budgetAlerts.title",
    descriptionKey: "budgetAlerts.description",
    detailKey: "budgetAlerts.detail",
  },
  weeklyInsights: {
    titleKey: "weeklyInsights.title",
    descriptionKey: "weeklyInsights.description",
    detailKey: "weeklyInsights.detail",
  },
  monthlyStory: {
    titleKey: "monthlyStory.title",
    descriptionKey: "monthlyStory.description",
    detailKey: "monthlyStory.detail",
  },
  accountRecovery: {
    titleKey: "accountRecovery.title",
    descriptionKey: "accountRecovery.description",
    detailKey: "accountRecovery.detail",
  },
  bankSyncAlerts: {
    titleKey: "bankSyncAlerts.title",
    descriptionKey: "bankSyncAlerts.description",
    detailKey: "bankSyncAlerts.detail",
  },
  creditCardDueReminders: {
    titleKey: "creditCardDueReminders.title",
    descriptionKey: "creditCardDueReminders.description",
    detailKey: "creditCardDueReminders.detail",
  },
  importReminders: {
    titleKey: "importReminders.title",
    descriptionKey: "importReminders.description",
    detailKey: "importReminders.detail",
  },
  growth: {
    titleKey: "tipsToGetStarted.title",
    descriptionKey: "tipsToGetStarted.description",
    detailKey: "tipsToGetStarted.detail",
  },
} as const;

const NOTIFICATION_STREAMS = [
  "budgetAlerts",
  "weeklyInsights",
  "monthlyStory",
  "accountRecovery",
  "bankSyncAlerts",
  "creditCardDueReminders",
  "importReminders",
  "growth",
] as const satisfies readonly NotificationStream[];

type MutationTarget = NotificationStream | "marketingOptOut" | null;

function getMutationTarget(
  input?: UpdateEmailNotificationPreferencesInput,
): MutationTarget {
  if (!input) return null;
  if (input.budgetAlertsEnabled !== undefined) return "budgetAlerts";
  if (input.weeklyInsightsEnabled !== undefined) return "weeklyInsights";
  if (input.monthlyStoryEnabled !== undefined) return "monthlyStory";
  if (input.accountRecoveryEnabled !== undefined) return "accountRecovery";
  if (input.bankSyncAlertsEnabled !== undefined) return "bankSyncAlerts";
  if (input.creditCardDueRemindersEnabled !== undefined)
    return "creditCardDueReminders";
  if (input.importRemindersEnabled !== undefined) return "importReminders";
  if (input.growthEmailsEnabled !== undefined) return "growth";
  if (input.marketingOptOut !== undefined) return "marketingOptOut";
  return null;
}

export default function Notifications() {
  const t = useTranslations("notificationPreferences");
  const preferencesQuery = useEmailNotificationPreferences();
  const updatePreferences = useUpdateEmailNotificationPreferences();
  const mutationTarget = getMutationTarget(updatePreferences.variables);

  const handleStreamChange = (
    stream: NotificationStream,
    preference: NotificationPreference,
    isMarketingOptedOut: boolean,
    nextEnabled: boolean,
  ) => {
    const viewState = getNotificationPreferenceViewState(
      preference,
      isMarketingOptedOut,
    );
    if (nextEnabled && !viewState.canEnable) return;

    updatePreferences.reset();
    updatePreferences.mutate(
      buildNotificationPreferencePatch(stream, nextEnabled),
    );
  };

  const handleMarketingOptOutChange = (nextOptedOut: boolean) => {
    if (updatePreferences.isPending) return;
    updatePreferences.reset();
    updatePreferences.mutate({ marketingOptOut: nextOptedOut });
  };

  const retryUpdate = () => {
    if (updatePreferences.variables) {
      updatePreferences.mutate(updatePreferences.variables);
    }
  };

  return (
    <div>
      <SettingsSection
        title={t("title")}
        description={t("description")}
      >
        <div>
          {!preferencesQuery.data ? (
            preferencesQuery.isPending ? (
              <NotificationPreferencesSkeleton loadingLabel={t("loading")} />
            ) : (
              <NotificationPreferencesLoadError
                isRetrying={preferencesQuery.isFetching}
                onRetry={() => preferencesQuery.refetch()}
              />
            )
          ) : (
            <div className="space-y-4">
              {preferencesQuery.isError ? (
                <NotificationPreferencesRefreshWarning
                  isRetrying={preferencesQuery.isFetching}
                  onRetry={() => preferencesQuery.refetch()}
                />
              ) : null}

              <MarketingOptOutControl
                disabled={updatePreferences.isPending}
                marketingOptOut={preferencesQuery.data.marketingOptOut}
                isMutationPending={
                  updatePreferences.isPending &&
                  mutationTarget === "marketingOptOut"
                }
                isMutationError={
                  updatePreferences.isError &&
                  mutationTarget === "marketingOptOut"
                }
                isMutationSuccess={
                  updatePreferences.isSuccess &&
                  mutationTarget === "marketingOptOut"
                }
                onChange={handleMarketingOptOutChange}
                onRetry={retryUpdate}
              />

              <div className="border-border border-t">
                {NOTIFICATION_STREAMS.flatMap((stream) => {
                  // A category an older API does not return gets no row.
                  const preference = preferencesQuery.data[stream];
                  return preference ? [{ preference, stream }] : [];
                }).map(({ preference, stream }, index) => (
                  <NotificationPreferenceControl
                    key={stream}
                    stream={stream}
                    preference={preference}
                    isMarketingOptedOut={preferencesQuery.data.marketingOptOut}
                    isFirst={index === 0}
                    mutationStream={mutationTarget}
                    isMutationPending={updatePreferences.isPending}
                    isMutationError={
                      updatePreferences.isError && mutationTarget === stream
                    }
                    isMutationSuccess={
                      updatePreferences.isSuccess && mutationTarget === stream
                    }
                    onChange={(nextEnabled) =>
                      handleStreamChange(
                        stream,
                        preference,
                        preferencesQuery.data.marketingOptOut,
                        nextEnabled,
                      )
                    }
                    onRetry={retryUpdate}
                  />
                ))}
              </div>

              <Text className="text-muted-foreground px-1 text-sm">
                {t("dataContext")}
              </Text>
            </div>
          )}
        </div>
      </SettingsSection>
    </div>
  );
}

interface NotificationPreferenceControlProps {
  stream: NotificationStream;
  preference: NotificationPreference;
  isMarketingOptedOut: boolean;
  isFirst: boolean;
  mutationStream: MutationTarget;
  isMutationPending: boolean;
  isMutationError: boolean;
  isMutationSuccess: boolean;
  onChange: (nextEnabled: boolean) => void;
  onRetry: () => void;
}

function NotificationPreferenceControl({
  stream,
  preference,
  isMarketingOptedOut,
  isFirst,
  mutationStream,
  isMutationPending,
  isMutationError,
  isMutationSuccess,
  onChange,
  onRetry,
}: NotificationPreferenceControlProps) {
  const t = useTranslations("notificationPreferences");
  const config = streamConfig[stream];
  const viewState = getNotificationPreferenceViewState(
    preference,
    isMarketingOptedOut,
  );
  const switchId = `notification-${stream}`;
  const descriptionId = `${switchId}-description`;
  const feedbackId = `${switchId}-feedback`;
  const isThisStreamPending = isMutationPending && mutationStream === stream;
  const switchDisabled = isMutationPending || !viewState.canChange;

  return (
    <section
      className={cn("py-5", !isFirst && "border-border border-t")}
      aria-labelledby={`${switchId}-title`}
    >
      <div className="flex items-start justify-between gap-5">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id={`${switchId}-title`}
              className="text-foreground text-sm font-semibold"
            >
              {t(config.titleKey)}
            </h3>
            {/* The switch already says it is on: only another state is named. */}
            {viewState.status !== "active" ? (
            <span className="border-border bg-muted text-foreground inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium">
              <StatusIcon status={viewState.status} />
              {t(`status.${viewState.status}`)}
            </span>
            ) : null}
          </div>

          {/* `Text` renders inline: as two inline runs the detail line ran on
              from the description with no space ("…amount.At most one…"). */}
          <Text
            id={descriptionId}
            className="text-muted-foreground block text-sm"
          >
            {t(config.descriptionKey)}
          </Text>
          <Text className="text-muted-foreground mt-1 block text-xs">
            {t(config.detailKey)}
          </Text>
        </div>

        <Label
          htmlFor={switchId}
          className={cn(
            "flex min-h-11 min-w-11 shrink-0 items-center justify-end",
            switchDisabled ? "cursor-not-allowed" : "cursor-pointer",
          )}
        >
          <Switch
            id={switchId}
            checked={preference.storedEnabled}
            disabled={switchDisabled}
            aria-label={t(
              preference.storedEnabled ? "toggleOffLabel" : "toggleOnLabel",
              { name: t(config.titleKey) },
            )}
            aria-describedby={`${descriptionId} ${feedbackId}`}
            onCheckedChange={onChange}
          />
        </Label>
      </div>

      <div id={feedbackId} className="mt-3" aria-live="polite">
        {viewState.pauseReason ? (
          <Text className="text-muted-foreground text-xs">
            {t(getPauseReasonKey(viewState.pauseReason))}
          </Text>
        ) : null}

        {isThisStreamPending ? (
          <Text className="text-muted-foreground text-xs">{t("saving")}</Text>
        ) : null}

        {isMutationSuccess ? (
          <Text className="text-muted-foreground text-xs">{t("saved")}</Text>
        ) : null}

        {isMutationError ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <Text className="text-destructive-text text-xs">
              {t("saveError")}
            </Text>
            <Button className="min-h-11 px-2" variant="link" onClick={onRetry}>
              {t("retry")}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

interface MarketingOptOutControlProps {
  disabled: boolean;
  marketingOptOut: boolean;
  isMutationPending: boolean;
  isMutationError: boolean;
  isMutationSuccess: boolean;
  onChange: (nextOptedOut: boolean) => void;
  onRetry: () => void;
}

function MarketingOptOutControl({
  disabled,
  marketingOptOut,
  isMutationPending,
  isMutationError,
  isMutationSuccess,
  onChange,
  onRetry,
}: MarketingOptOutControlProps) {
  const t = useTranslations("notificationPreferences");
  const switchId = "notification-marketing-opt-out";
  const descriptionId = `${switchId}-description`;
  const feedbackId = `${switchId}-feedback`;

  return (
    <section
      className="py-1"
      aria-labelledby={`${switchId}-title`}
    >
      <div className="flex items-start justify-between gap-5">
        <div className="flex min-w-0 items-start gap-3">
          <BellOff
            className="text-muted-foreground mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <h3
              id={`${switchId}-title`}
              className="text-foreground text-sm font-semibold"
            >
              {t("marketingOptOut.title")}
            </h3>
            <Text id={descriptionId} className="text-muted-foreground text-sm">
              {t("marketingOptOut.description")}
            </Text>
          </div>
        </div>

        <Label
          htmlFor={switchId}
          className={cn(
            "flex min-h-11 min-w-11 shrink-0 items-center justify-end",
            disabled ? "cursor-not-allowed" : "cursor-pointer",
          )}
        >
          <Switch
            id={switchId}
            checked={marketingOptOut}
            disabled={disabled}
            aria-label={t(
              marketingOptOut
                ? "marketingOptOut.toggleOffLabel"
                : "marketingOptOut.toggleOnLabel",
            )}
            aria-describedby={`${descriptionId} ${feedbackId}`}
            onCheckedChange={onChange}
          />
        </Label>
      </div>

      <div id={feedbackId} className="mt-3" aria-live="polite">
        {isMutationPending ? (
          <Text className="text-muted-foreground text-xs">{t("saving")}</Text>
        ) : null}

        {isMutationSuccess ? (
          <Text className="text-muted-foreground text-xs">{t("saved")}</Text>
        ) : null}

        {isMutationError ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <Text className="text-destructive-text text-xs">
              {t("saveError")}
            </Text>
            <Button className="min-h-11 px-2" variant="link" onClick={onRetry}>
              {t("retry")}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function getPauseReasonKey(reason: NotificationPreferencePauseReason) {
  switch (reason) {
    case "delivery":
      return "pauseReason.delivery" as const;
    case "marketingOptOut":
      return "pauseReason.marketingOptOut" as const;
    case "generic":
      return "pauseReason.generic" as const;
    default:
      return "pauseReason.generic" as const;
  }
}

function StatusIcon({ status }: { status: "active" | "paused" | "off" }) {
  const className = "size-3.5 shrink-0";
  if (status === "active") {
    return <CircleCheck className={className} aria-hidden="true" />;
  }
  if (status === "paused") {
    return <CirclePause className={className} aria-hidden="true" />;
  }
  return <Circle className={className} aria-hidden="true" />;
}

function NotificationPreferencesLoadError({
  isRetrying,
  onRetry,
}: {
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("notificationPreferences");

  return (
    <div className="border-border bg-card rounded-lg border p-5" role="alert">
      <h3 className="text-foreground text-base font-medium">{t("loadError.title")}</h3>
      <Text className="text-muted-foreground mt-2 text-sm">
        {t("loadError.description")}
      </Text>
      <Button
        className="mt-4 min-h-11"
        variant="outline"
        onClick={onRetry}
        loading={isRetrying}
      >
        {t("retry")}
      </Button>
    </div>
  );
}

function NotificationPreferencesRefreshWarning({
  isRetrying,
  onRetry,
}: {
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("notificationPreferences");

  return (
    <div
      className="border-border bg-muted flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
      role="status"
      aria-live="polite"
    >
      <div>
        <Text className="text-foreground text-sm font-medium">
          {t("refreshWarning.title")}
        </Text>
        <Text className="text-muted-foreground mt-1 text-sm">
          {t("refreshWarning.description")}
        </Text>
      </div>
      <Button
        className="min-h-11 shrink-0 self-start sm:self-auto"
        variant="outline"
        onClick={onRetry}
        loading={isRetrying}
      >
        {t("retry")}
      </Button>
    </div>
  );
}

function NotificationPreferencesSkeleton({
  loadingLabel,
}: {
  loadingLabel: string;
}) {
  return (
    <div
      className="space-y-4"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">{loadingLabel}</span>

      <div className="border-border bg-muted/40 rounded-lg border px-5 py-5">
        <div className="flex items-start justify-between gap-5">
          <div className="w-full max-w-lg space-y-3">
            <Skeleton className="h-5 w-56" />
            <Skeleton className="h-4 w-full" />
          </div>
          <Skeleton className="h-6 w-11 rounded-full" />
        </div>
      </div>

      <div className="border-border border-t">
        {NOTIFICATION_STREAMS.map((stream, index) => (
          <div
            key={stream}
            className={cn("py-5", index > 0 && "border-border border-t")}
          >
            <div className="flex items-start justify-between gap-5">
              <div className="w-full max-w-lg space-y-3">
                <Skeleton className="h-5 w-36" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-3 w-3/4" />
              </div>
              <Skeleton className="h-6 w-11 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
