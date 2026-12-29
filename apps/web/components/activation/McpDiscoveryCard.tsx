"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import { useMcpDiscovery } from "@/lib/api/user/useMcpDiscovery";
import useUpdateUserPreferences from "@/lib/api/user-preferences/useUpdateUserPreferences";
import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { useMcpDiscoveryReady } from "@/lib/reports/mcp-discovery";

export function McpDiscoveryCard() {
  const t = useTranslations("connectAiClient");
  const oauth = useConfirmedFeature(
    (features) => features.mcp === true && features.mcpOAuth === true,
  );
  const ready = useMcpDiscoveryReady();
  const preferences = useUserPreferences();
  const update = useUpdateUserPreferences();
  const enabled =
    ready &&
    oauth &&
    preferences.isSuccess &&
    preferences.data.aiHidden === false &&
    !preferences.data.mcpDiscoveryDismissed;
  const discovery = useMcpDiscovery(enabled);
  const visible =
    enabled &&
    discovery.isSuccess &&
    !discovery.isFetching &&
    discovery.data === true;
  useTrackNudgeShown("ai_connections", visible);
  if (!visible) return null;

  return (
    <aside className="border-border bg-card flex items-start gap-4 rounded-lg border p-4 text-sm">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{t("discovery-title")}</p>
        <p className="text-muted-foreground">{t("discovery-description")}</p>
        <Link
          href="/settings?tab=api-tokens&connect=oauth"
          className="text-primary inline-flex min-h-11 items-center font-medium hover:underline"
          onClick={() =>
            track("in_app_nudge_interacted", {
              action: "clicked",
              nudge: "ai_connections",
            })
          }
        >
          {t("discovery-action")}
        </Link>
        {update.isError ? (
          <p role="alert" className="text-destructive-text">
            {t("discovery-error")}
          </p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 shrink-0"
        aria-label={t("discovery-dismiss")}
        disabled={update.isPending}
        onClick={() =>
          update.mutate(
            { mcpDiscoveryDismissed: true },
            {
              onSuccess: () =>
                track("in_app_nudge_interacted", {
                  action: "dismissed",
                  nudge: "ai_connections",
                }),
            },
          )
        }
      >
        <X aria-hidden="true" />
      </Button>
    </aside>
  );
}
