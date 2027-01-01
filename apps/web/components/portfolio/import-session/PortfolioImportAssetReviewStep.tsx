"use client";

import type { ImportFunnel } from "@wondermoney/shared/analytics";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { importFailureReason } from "@/lib/analytics/import-failure";
import type {
  PortfolioImportAssetGroupPreview,
  PortfolioImportPreviewRow,
  PortfolioImportSessionPreviewResponse,
} from "@/lib/api/portfolio/importSessionTypes";
import useConfirmPortfolioImportAssetMappings, {
  type UnknownImportTicker,
} from "@/lib/api/portfolio/useConfirmPortfolioImportAssetMappings";
import {
  buildPortfolioImportAssetReviewDecisionsPayload,
  getPendingAssetReviewGroupIds,
  isBlockingAssetReviewGroup,
} from "@/lib/portfolio/import-session-asset-review";

import {
  PortfolioImportAssetGroupCard,
  type PortfolioImportAssetGroupDecision,
} from "./PortfolioImportAssetGroupCard";
import { PortfolioImportStatusBadge } from "./PortfolioImportStatusBadge";
import { PortfolioImportStepRecoveryAlert } from "./PortfolioImportStepRecoveryAlert";

interface PortfolioImportAssetReviewStepProps {
  /** What analytics was told of this import so far. */
  funnel?: ImportFunnel;
  importSessionId: number;
  onPreviewRefetch: () => Promise<unknown>;
  preview?: PortfolioImportSessionPreviewResponse;
}

function getGroupRows(
  preview: PortfolioImportSessionPreviewResponse | undefined,
  groupId: number,
) {
  const rows = [
    ...(preview?.rows.ready ?? []),
    ...(preview?.rows.duplicate ?? []),
    ...(preview?.rows.invalid ?? []),
    ...(preview?.rows.needsAssetReview ?? []),
  ];

  return rows.filter((row) => row.assetGroupId === groupId);
}

// Pre-select the recommended candidate for every blocking group the user has
// not decided yet. Returns `current` itself when nothing changes.
function withRecommendedDecisions(
  current: Record<number, PortfolioImportAssetGroupDecision>,
  groups: NonNullable<PortfolioImportSessionPreviewResponse["assetGroups"]>,
): Record<number, PortfolioImportAssetGroupDecision> {
  let next = current;

  for (const group of groups) {
    if (!isBlockingAssetReviewGroup(group)) continue;
    if (next[group.id]) continue;

    const recommendedCandidate =
      group.recommendedCandidateId == null
        ? undefined
        : group.candidates?.find(
            (candidate) =>
              candidate.id === group.recommendedCandidateId ||
              candidate.isRecommended,
          );

    if (!recommendedCandidate) continue;

    if (next === current) {
      next = { ...current };
    }

    next[group.id] = {
      action: "use_candidate",
      candidateId: recommendedCandidate.id,
    };
  }

  return next;
}

export function PortfolioImportAssetReviewStep({
  funnel,
  importSessionId,
  onPreviewRefetch,
  preview,
}: PortfolioImportAssetReviewStepProps) {
  const t = useTranslations();
  const confirmAssetMappings = useConfirmPortfolioImportAssetMappings();
  const [decisions, setDecisions] = useState<
    Record<number, PortfolioImportAssetGroupDecision>
  >(() => withRecommendedDecisions({}, preview?.assetGroups ?? []));
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unknownTickers, setUnknownTickers] = useState<UnknownImportTicker[]>(
    [],
  );

  const blockingGroups = useMemo(
    () => preview?.assetGroups.filter(isBlockingAssetReviewGroup) ?? [],
    [preview?.assetGroups],
  );
  const resolvedGroups = useMemo(
    () =>
      preview?.assetGroups.filter(
        (group) =>
          group.status !== "skipped" && !isBlockingAssetReviewGroup(group),
      ) ?? [],
    [preview?.assetGroups],
  );

  // Seed recommended decisions whenever the preview's asset groups change,
  // adjusting during render rather than in an effect.
  const assetGroups = preview?.assetGroups;
  const [seededAssetGroups, setSeededAssetGroups] = useState(assetGroups);
  if (assetGroups !== seededAssetGroups) {
    setSeededAssetGroups(assetGroups);
    const next = withRecommendedDecisions(decisions, assetGroups ?? []);
    if (next !== decisions) setDecisions(next);
  }

  const pendingBlockingGroups = getPendingAssetReviewGroupIds(
    blockingGroups,
    decisions,
  );
  const isComplete = pendingBlockingGroups.length === 0;

  const onSubmit = async () => {
    if (!preview || !isComplete || saving) return;

    const payload = buildPortfolioImportAssetReviewDecisionsPayload(
      blockingGroups,
      decisions,
    );
    if (!payload.length) return;

    setSaveFailed(false);
    setSaving(true);
    try {
      const unknown = await confirmAssetMappings.mutateAsync({
        importSessionId,
        decisions: payload,
      });

      if (unknown.length > 0) {
        funnel?.failed({ reason: "feature_disabled", step: "review" });
      } else {
        funnel?.progressed();
      }
      setUnknownTickers(unknown);
      // A ticker the server doesn't know stays in its field, to be corrected.
      setDecisions((current) =>
        Object.fromEntries(
          unknown.flatMap(({ groupId }) =>
            current[groupId] ? [[groupId, current[groupId]]] : [],
          ),
        ),
      );
      await onPreviewRefetch();
    } catch (error) {
      funnel?.failed({
        reason: importFailureReason(error, "review"),
        step: "review",
      });
      // Earlier batches may have reached the server. Re-read the preview so
      // subsequent submissions start from the remaining blocking groups.
      await onPreviewRefetch().catch(() => undefined);
      setSaveFailed(true);
      toast.error(t("portfolio-import-asset-review-error-title"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-live="polite" role="status" className="flex flex-col gap-3">
      {saveFailed ? (
        <PortfolioImportStepRecoveryAlert
          descriptionKey="portfolio-import-asset-review-error-description"
          onDiscard={() => {
            setDecisions({});
            setSaveFailed(false);
          }}
          onRetry={onSubmit}
          primaryActionKey="portfolio-import-asset-review-error-retry"
          secondaryActionKey="portfolio-import-asset-review-error-discard"
          titleKey="portfolio-import-asset-review-error-title"
        />
      ) : null}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="text-foreground text-base font-semibold tracking-tight">
            {t("portfolio-import-asset-review-title")}
          </h3>
          <p className="text-muted-foreground max-w-2xl text-sm leading-6">
            {t("portfolio-import-asset-review-description")}
          </p>
        </div>

        <PortfolioImportStatusBadge
          status={preview?.status ?? "needs_asset_review"}
        />
      </div>

      {!blockingGroups.length && !resolvedGroups.length ? (
        <Alert>
          <AlertTitle>{t("portfolio-import-asset-review-title")}</AlertTitle>
          <AlertDescription>
            {t("portfolio-import-asset-review-description")}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-3">
        {blockingGroups.map((group) => {
          const groupDecision = decisions[group.id];

          return (
            <PortfolioImportAssetGroupCard
              key={group.id}
              affectedRows={getGroupRows(preview, group.id)}
              decision={groupDecision}
              group={group}
              onSelectCandidate={(candidateId) => {
                setDecisions((current) => ({
                  ...current,
                  [group.id]: { action: "use_candidate", candidateId },
                }));
              }}
              onSelectExternalSymbol={({ symbol, name }) => {
                setDecisions((current) => ({
                  ...current,
                  [group.id]: { action: "use_external_symbol", symbol, name },
                }));
              }}
              onSkipGroup={() => {
                setDecisions((current) => ({
                  ...current,
                  [group.id]: {
                    action: "skip_group",
                    skipReason: t("portfolio-import-skip-group-description"),
                  },
                }));
              }}
              selectedCandidateId={
                groupDecision?.action === "use_candidate"
                  ? groupDecision.candidateId
                  : undefined
              }
              selectedExternalSymbol={
                groupDecision?.action === "use_external_symbol"
                  ? groupDecision.symbol
                  : undefined
              }
              selectedExternalSymbolName={
                groupDecision?.action === "use_external_symbol"
                  ? groupDecision.name
                  : undefined
              }
              selectedSkipReason={
                groupDecision?.action === "skip_group"
                  ? groupDecision.skipReason
                  : undefined
              }
              unknownTicker={
                unknownTickers.find(({ groupId }) => groupId === group.id)
                  ?.symbol
              }
            />
          );
        })}
      </div>

      {resolvedGroups.length > 0 ? (
        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value="resolved-assets" className="border-t pt-1">
            <AccordionTrigger className="py-2 text-sm font-medium hover:no-underline">
              {t("portfolio-import-resolved-assets")}
            </AccordionTrigger>
            <AccordionContent>
              <div className="grid gap-2">
                {resolvedGroups.map((group) => {
                  const rowCount = getGroupRows(preview, group.id).length;
                  const assetName =
                    group.identity.brokerAssetName ??
                    t("portfolio-import-unresolved-assets");

                  return (
                    <div
                      key={group.id}
                      className="flex items-center justify-between gap-3 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="text-foreground truncate text-sm font-medium">
                          {assetName}
                        </div>
                        <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono tabular-nums">
                            #{group.id}
                          </span>
                          <span className="font-mono tabular-nums">
                            {rowCount}
                          </span>
                          <span>{t("portfolio-import-affected-rows")}</span>
                        </div>
                      </div>

                      <PortfolioImportStatusBadge status={group.status} />
                    </div>
                  );
                })}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      ) : null}

      <div className="bg-background sticky bottom-0 flex flex-col gap-2 border-t pt-2">
        {!isComplete ? (
          <div className="text-muted-foreground text-sm">
            {t("portfolio-import-asset-review-pending-groups", {
              count: pendingBlockingGroups.length,
            })}
          </div>
        ) : null}

        <Button
          type="button"
          onClick={onSubmit}
          disabled={!isComplete || saving}
        >
          {t("save")}
        </Button>
      </div>
    </section>
  );
}
