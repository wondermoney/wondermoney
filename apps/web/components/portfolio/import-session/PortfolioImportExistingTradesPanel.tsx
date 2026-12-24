"use client";

import type { ImportFunnel } from "@wondermoney/shared/analytics";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { importFailureReason } from "@/lib/analytics/import-failure";
import type {
  PortfolioImportPreviewRow,
  PortfolioImportSessionPreviewResponse,
} from "@/lib/api/portfolio/importSessionTypes";
import useUpdatePortfolioImportRowInclusion from "@/lib/api/portfolio/useUpdatePortfolioImportRowInclusion";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";

interface PortfolioImportExistingTradesPanelProps {
  /** What analytics was told of this import so far. */
  funnel?: ImportFunnel;
  importSessionId: number;
  onPreviewRefetch: () => Promise<unknown>;
  preview: PortfolioImportSessionPreviewResponse;
}

function rowAssetLabel(row: PortfolioImportPreviewRow) {
  const normalized = row.normalized ?? {};
  for (const key of ["ticker", "isin", "assetName"] as const) {
    const value = normalized[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function rowNumber(row: PortfolioImportPreviewRow, key: "quantity" | "unitPrice") {
  const value = row.normalized?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Positions files (the caller renders it only for one): the rows for assets the portfolio already trades. An opening buy on top of
 * those trades would count the holding twice, so they are skipped unless the person includes
 * them, one by one or all at once. The preview lists only its first rows; "Include all" and
 * "Skip all" reach the rest.
 */
export function PortfolioImportExistingTradesPanel({
  funnel,
  importSessionId,
  onPreviewRefetch,
  preview,
}: PortfolioImportExistingTradesPanelProps) {
  const t = useTranslations();
  const formatNumber = useFormatNumber();
  const updateInclusion = useUpdatePortfolioImportRowInclusion();
  // A row's id while its switch is saved, or "all" while every row is.
  const [pending, setPending] = useState<number | "all">();
  const rows = preview.rows.existingTrades ?? [];
  const total = Math.max(preview.summary.existingTradeRows ?? rows.length, rows.length);
  const skipped =
    preview.summary.existingTradeSkippedRows ??
    rows.filter((row) => row.status !== "ready").length;
  const unlisted = total - rows.length;

  if (rows.length === 0) return null;

  const save = async (
    target: number | "all",
    decision: { allExistingTrades: boolean } | { rows: { include: boolean; rowId: number }[] },
  ) => {
    setPending(target);
    try {
      await updateInclusion.mutateAsync({ importSessionId, ...decision });
      funnel?.progressed();
      await onPreviewRefetch();
    } catch (error) {
      funnel?.failed({
        reason: importFailureReason(error, "review"),
        step: "review",
      });
      toast.error(t("server-error"), { duration: 9000 });
    } finally {
      setPending(undefined);
    }
  };
  const onToggle = (row: PortfolioImportPreviewRow, include: boolean) =>
    save(row.id, { rows: [{ include, rowId: row.id }] });
  const onAll = (include: boolean) => save("all", { allExistingTrades: include });

  return (
    <Alert variant="warning" className="py-3">
      <AlertTitle>{t("portfolio-import-existing-trades-title", { count: total })}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <p className="text-sm leading-6">{t("portfolio-import-existing-trades-description")}</p>
        <ul className="divide-border/60 flex flex-col divide-y">
          {rows.map((row) => {
            const included = row.status === "ready";
            const label = rowAssetLabel(row) ?? t("portfolio-import-existing-trades-row", { row: row.rowNumber });
            const quantity = rowNumber(row, "quantity");
            const switchId = `existing-trades-row-${row.id}`;
            return (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <label htmlFor={switchId} className="text-foreground block truncate text-sm font-medium">
                    {label}
                  </label>
                  <div className="text-muted-foreground text-xs">
                    {quantity === undefined
                      ? t("portfolio-import-existing-trades-row", { row: row.rowNumber })
                      : t("portfolio-import-existing-trades-quantity", { quantity: formatNumber(quantity), row: row.rowNumber })}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-muted-foreground text-xs" aria-hidden="true">
                    {included ? t("portfolio-import-existing-trades-included") : t("portfolio-import-existing-trades-skipped")}
                  </span>
                  <Switch
                    id={switchId}
                    checked={included}
                    disabled={pending !== undefined}
                    aria-label={t("portfolio-import-existing-trades-include", { asset: label })}
                    onCheckedChange={(checked) => void onToggle(row, checked)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        {unlisted > 0 ? (
          <p className="text-sm leading-6">
            {t("portfolio-import-existing-trades-unlisted", { count: unlisted })}
          </p>
        ) : null}
        {total > 1 ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending !== undefined || skipped === 0}
              onClick={() => void onAll(true)}
            >
              {t("portfolio-import-existing-trades-include-all")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending !== undefined || skipped === total}
              onClick={() => void onAll(false)}
            >
              {t("portfolio-import-existing-trades-skip-all")}
            </Button>
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
