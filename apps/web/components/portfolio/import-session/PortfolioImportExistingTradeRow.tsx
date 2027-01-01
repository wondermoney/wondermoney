"use client";

import { useTranslations } from "next-intl";

import type { PortfolioImportPreviewRow } from "@/lib/api/portfolio/importSessionTypes";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";

/** What the file calls the row's asset. */
export function rowAssetLabel(row: PortfolioImportPreviewRow) {
  const normalized = row.normalized ?? {};
  for (const key of ["ticker", "isin", "assetName"] as const) {
    const value = normalized[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

/** A positions row whose asset already has trades: its asset, where it is in the file, and how many units. */
export function PortfolioImportExistingTradeRow({
  htmlFor,
  row,
}: {
  /** The switch the asset names, when the row has one. */
  htmlFor?: string;
  row: PortfolioImportPreviewRow;
}) {
  const t = useTranslations();
  const formatNumber = useFormatNumber();
  const label = rowAssetLabel(row) ?? t("portfolio-import-existing-trades-row", { row: row.rowNumber });
  const quantity = row.normalized?.quantity;
  const labelClass = "text-foreground block truncate text-sm font-medium";
  return (
    <div className="min-w-0">
      {htmlFor ? (
        <label htmlFor={htmlFor} className={labelClass}>{label}</label>
      ) : (
        <span className={labelClass}>{label}</span>
      )}
      <div className="text-muted-foreground text-xs">
        {typeof quantity === "number" && Number.isFinite(quantity)
          ? t("portfolio-import-existing-trades-quantity", { quantity: formatNumber(quantity), row: row.rowNumber })
          : t("portfolio-import-existing-trades-row", { row: row.rowNumber })}
      </div>
    </div>
  );
}
