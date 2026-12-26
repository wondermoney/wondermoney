"use client";

import { useTranslations } from "next-intl";

import AssistantProposalCard from "@/components/assistant/AssistantProposalCard";
import useAssistantProposals from "@/lib/api/assistant/useAssistantProposals";
import useAiHidden from "@/lib/api/user-preferences/useAiHidden";
import { cn } from "@/lib/utils";

import { Button } from "../ui/button";
import { Text } from "../ui/Typography";

/**
 * Settings › Assistant › Pending changes: the proposals waiting for a decision,
 * mostly from MCP clients, which have no chat to show a card in. Gone entirely
 * when the person hid AI; the API refuses these routes then anyway.
 */
export default function AssistantPendingChanges({
  className,
}: {
  /** The tab without assistant settings shows the list alone, with no divider above it. */
  className?: string;
}) {
  const t = useTranslations("assistant.proposals");
  const tCommon = useTranslations();
  const aiHidden = useAiHidden();
  const { data, isError, isFetching, isLoading, refetch } = useAssistantProposals("pending", {
    enabled: !aiHidden,
  });

  if (aiHidden) return null;

  const proposals = data?.proposals ?? [];

  return (
    <div
      className={cn("border-border/60 space-y-4 border-t pt-6", className)}
      data-testid="assistant-pending-changes"
    >
      <div className="space-y-1">
        <h3 className="text-foreground text-base font-medium">{t("pendingTitle")}</h3>
        <Text className="text-muted-foreground text-sm">
          {t("pendingDescription")}
        </Text>
      </div>

      {isLoading ? (
        <Text className="text-muted-foreground text-sm">
          {t("pendingLoading")}
        </Text>
      ) : isError ? (
        <div className="space-y-2" role="status">
          <Text className="text-destructive-text text-sm">
            {t("pendingError")}
          </Text>
          <Button type="button" variant="outline" size="sm" loading={isFetching} onClick={() => void refetch()}>
            {tCommon("retry")}
          </Button>
        </div>
      ) : proposals.length === 0 ? (
        <Text className="text-muted-foreground text-sm">
          {t("pendingEmpty")}
        </Text>
      ) : (
        <div className="space-y-3">
          {proposals.map((proposal) => (
            <AssistantProposalCard
              key={proposal.id}
              proposal={proposal}
              showSource
            />
          ))}
        </div>
      )}
    </div>
  );
}
