"use client";

import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import React, { useCallback, useMemo, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Table } from "@/components/ui/Table";
import TableCellDefault from "@/components/ui/Table/Cell/TableCellDefault";
import {
  type ColumnDef,
  createColumnHelper,
  type Row,
} from "@/components/ui/Table/features";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import { combineCompleteness } from "@/lib/api/completeness";
import { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import { useFormatQuantity } from "@/lib/privacy/useFormatQuantity";
import { cn } from "@/lib/utils";
import { getDeltaClassName } from "@/lib/utils/formatCurrency";
import { unitPriceDigits } from "@/lib/utils/unitPriceDigits";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { FinancialAssetLogo } from "../FinancialAssetLogo";
import { Badge } from "../ui/badge";
import { Progress } from "../ui/progress";
import CellNumeric from "../ui/Table/Cell/CellNumeric";
import { FeeConversionMarker } from "./FeeConversionNotice";
import PortfolioHoldingDetailsModal from "./PortfolioHoldingDetailsModal";
import { StalePriceMarker, SymbolUnrecognisedMarker } from "./StalePriceMarker";

// A figure that has nothing to be worked out from: a holding whose symbol
// the provider doesn't recognise and that has no price. The price cell says
// why; the figures that follow from the price stay a neutral dash, not
// "waiting", since nothing is on its way.
const NOT_VALUED = "—";

/** A trade no exchange rate converts leaves the holding's cost, and so its gains, unknown. */
const costIsUnknown = (holding: PortfolioHolding) =>
  holding.completeness?.isComplete === false;

// Gains are a delta against cost, so they keep their colour — but through
// the shared helper rather than a third private copy of the same ternary.
const getFinancialColor = getDeltaClassName;

interface PortfolioHoldingsTableProps {
  transactions: PortfolioHolding[];
  portfolioId?: string;
  /** The overview's member filter, for the combined view's holding totals. */
  memberKeys?: readonly string[];
}

const PortfolioHoldingsTable: React.FC<PortfolioHoldingsTableProps> =
  React.memo(({ transactions, portfolioId, memberKeys }) => {
    const t = useTranslations();
    const formatPercentage = useFormatPercentage();
    const formatCurrency = useFormatCurrency();
    const formatQuantity = useFormatQuantity();

    const missingPricing = transactions.some((transaction) => {
      const assetType = transaction.financialAssetType.toLowerCase();
      // Cash and Savings Certificate holdings are valued without a market
      // price by design (cash is 1:1, CA is valued by accrual) — their
      // null currentPrice must not trigger the "waiting for prices" state.
      const isPricelessByDesign =
        assetType === "cash" || assetType === "savings certificate";
      // A symbol the provider doesn't recognise has no price on its way: its
      // row says so itself, and it is not something still to arrive.
      return (
        !isPricelessByDesign &&
        transaction.symbolUnrecognised !== true &&
        (transaction.currentPrice == null ||
          transaction.currentValue == null ||
          transaction.allocation == null)
      );
    });
    const readinessNote = missingPricing
      ? t("portfolio-holdings-partial-note")
      : null;
    // The server unions trade identities across open cost and realized gains.
    // Older servers only expose each part; retain their existing fallback.
    const costCompleteness = useMemo(
      () =>
        combineCompleteness(
          transactions.map((transaction) =>
            transaction.gainsCompleteness ??
              (transaction.completeness?.isComplete === false
                ? transaction.completeness
                : (transaction.realizedCompleteness ?? transaction.completeness)),
          ),
        ),
      [transactions],
    );

    const [
      isPortfolioTransactionDetailsModalOpen,
      setIsPortfolioTransactionDetailsModalOpen,
    ] = useState(false);

    const [selectedHolding, setSelectedHolding] =
      useState<PortfolioHolding | null>(null);

    const onClosePortfolioTransactionDetailsModal = () => {
      setIsPortfolioTransactionDetailsModalOpen(false);
      setSelectedHolding(null);
    };

    const onRowClick = useCallback((row: Row<PortfolioHolding>) => {
      setSelectedHolding(row.original);
      setIsPortfolioTransactionDetailsModalOpen(true);
    }, []);

    const columnHelper = useMemo(
      () => createColumnHelper<PortfolioHolding>(),
      [],
    );

    // Memoize columns to prevent unnecessary table re-renders
    // https://github.com/TanStack/table/issues/4382#issuecomment-1801830220
    const columns: ColumnDef<PortfolioHolding, any>[] = useMemo(
      () => [
        columnHelper.accessor("financialAssetSymbol", {
          header: t("ticker"),
          cell: (info) => (
            <div
              className={cn(
                "flex items-center gap-2",
                (info.row.original.isInvalid ||
                  info.row.original.quantity < 0) &&
                  "text-warning-text rounded-md px-2 py-1",
              )}
            >
              <FinancialAssetLogo
                symbol={info.getValue()}
                logoUrl={info.row.original.financialAssetLogoUrl}
              />
              <span className="text-foreground text-sm">
                {info.getValue().replace("CURRENCY_", "")}
              </span>
              {(info.row.original.isInvalid ||
                info.row.original.quantity < 0) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRowClick(info.row);
                  }}
                  className="border-warning-text/30 bg-background text-warning-text inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
                >
                  <AlertTriangle className="size-3" />
                  {t("invalid-quantity")}
                </button>
              )}
              {info.row.original.feeConversionIncomplete ? (
                <FeeConversionMarker />
              ) : null}
            </div>
          ),
        }),
        columnHelper.accessor("currentValue", {
          header: () => (
            <div className="min-w-[7.5rem] text-right">
              {t("current-value")}
            </div>
          ),
          cell: (info) =>
            info.row.original.financialAssetType.toLowerCase() ===
            "cash" ? null : (
              <CellNumeric className="min-w-[7.5rem] text-right">
                {info.getValue() != null
                  ? formatCurrency(info.getValue(), info.row.original.currency)
                  : info.row.original.symbolUnrecognised
                    ? NOT_VALUED
                    : t("portfolio-holdings-value-pending")}
              </CellNumeric>
            ),
        }),
        columnHelper.accessor("unrealizedGains", {
          header: () => (
            <div className="min-w-44 pr-4 text-right whitespace-nowrap">
              {t("gain-loss")}
            </div>
          ),
          cell: (info) => {
            const gains = info.getValue();
            const gainsPercent = info.row.original.unrealizedGainsPercentage;
            if (gains == null)
              return (
                <CellNumeric className="text-muted-foreground inline-block min-w-44 pr-4 text-right whitespace-nowrap">
                  {info.row.original.symbolUnrecognised ||
                  costIsUnknown(info.row.original)
                    ? NOT_VALUED
                    : t("portfolio-holdings-gains-pending")}
                </CellNumeric>
              );
            return (
              <CellNumeric
                className={cn(
                  "inline-block min-w-44 pr-4 text-right whitespace-nowrap",
                  getFinancialColor(gains),
                )}
              >
                <Amount value={gains} currency={info.row.original.currency} />
                {gainsPercent != null && (
                  <span className="ml-1 text-xs">
                    (
                    {formatPercentage(gainsPercent / 100, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                      signDisplay: "exceptZero",
                    })}
                    )
                  </span>
                )}
              </CellNumeric>
            );
          },
        }),
        columnHelper.accessor("allocation", {
          header: () => <div className="min-w-28">{t("allocation")}</div>,
          cell: (info) => (
            <div className="flex min-w-28 items-center gap-4">
              {info.getValue() != null ? (
                <>
                  <Progress value={info.getValue() as any} className="w-12" />
                  <span className="text-foreground font-mono text-sm font-semibold">
                    {formatPercentage(Number(info.getValue()) / 100, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground text-sm leading-5">
                  {info.row.original.symbolUnrecognised
                    ? NOT_VALUED
                    : t("portfolio-holdings-allocation-pending")}
                </span>
              )}
            </div>
          ),
        }),
        columnHelper.accessor("quantity", {
          header: () => (
            <div className="min-w-[5rem] text-right">{t("quantity")}</div>
          ),
          cell: (info) =>
            info.row.original.financialAssetType.toLowerCase() ===
            "cash" ? null : (
              <TableCellDefault
                value={formatQuantity(info.getValue(), {
                  maximumFractionDigits: 6,
                })}
                className="block min-w-20 text-right font-mono"
              />
            ),
        }),
        columnHelper.accessor("financialAssetType", {
          header: t("type"),
          cell: (info) => (
            // Badge has no colour prop, so the old per-type `color` fell
            // through to the DOM and every type rendered as a violet fill.
            // Asset type is a category, not status or an action: neutral.
            <Badge variant="outline">{t(info.getValue() as any)}</Badge>
          ),
        }),
        columnHelper.accessor("averageBuyPrice", {
          header: () => (
            <div className="min-w-[7.5rem] text-right">
              {t("average-price")}
            </div>
          ),
          cell: (info) =>
            info.row.original.financialAssetType.toLowerCase() ===
            "cash" ? null : costIsUnknown(info.row.original) ? (
              <CellNumeric className="text-muted-foreground min-w-[7.5rem] text-right">
                {NOT_VALUED}
              </CellNumeric>
            ) : (
              <CellNumeric className="min-w-[7.5rem] text-right">
                <Amount
                  value={info.getValue()}
                  currency={info.row.original.currency}
                  {...unitPriceDigits(
                    info.getValue(),
                    info.row.original.currency,
                  )}
                />
              </CellNumeric>
            ),
        }),
        columnHelper.accessor("currentPrice", {
          header: () => (
            <div className="min-w-[7.5rem] text-right">
              {t("current-price")}
            </div>
          ),
          cell: (info) =>
            // Savings Certificates are valued by accrual, not market price —
            // they have no currentPrice by design, so never show the
            // "waiting for prices" state for them (see the accrual panel in
            // the holding details modal for their actual valuation).
            info.row.original.financialAssetType.toLowerCase() ===
            "savings certificate" ? null : info.getValue() != null ? (
              <CellNumeric className="min-w-[7.5rem] text-right">
                {info.row.original.priceStale ? <StalePriceMarker /> : null}
                <Amount
                  value={info.getValue()}
                  currency={info.row.original.currency}
                  {...unitPriceDigits(
                    info.getValue(),
                    info.row.original.currency,
                  )}
                />
              </CellNumeric>
            ) : info.row.original.symbolUnrecognised ? (
              // No price comes until the provider knows the symbol again: say
              // so, rather than "waiting for prices".
              <CellNumeric className="min-w-[7.5rem] text-right">
                <SymbolUnrecognisedMarker />
              </CellNumeric>
            ) : (
              <CellNumeric className="text-muted-foreground min-w-[7.5rem] text-right">
                {t("portfolio-holdings-price-pending")}
              </CellNumeric>
            ),
        }),
        columnHelper.accessor("realizedGains", {
          header: () => (
            <div className="min-w-[8rem] text-right whitespace-nowrap">
              {t("holdings-realized-gains")}
            </div>
          ),
          cell: (info) => (
            <CellNumeric className="min-w-[8rem] text-right whitespace-nowrap">
              <Amount
                value={info.getValue()}
                currency={info.row.original.currency}
                tone="delta"
                signed
              />
            </CellNumeric>
          ),
        }),
      ],
      [
        columnHelper,
        formatCurrency,
        formatPercentage,
        formatQuantity,
        t,
        onRowClick,
      ],
    );

    return (
      <div className="px-3 sm:px-4">
        {readinessNote ? (
          <div className="border-border border-b px-5 py-3">
            <p className="text-muted-foreground text-xs leading-5">
              {readinessNote}
            </p>
          </div>
        ) : null}
        {costCompleteness?.isComplete === false ? (
          <div className="border-border border-b px-5 py-3">
            <UnconvertedAmountsNotice
              completeness={costCompleteness}
              className="text-xs leading-5"
            />
          </div>
        ) : null}
        <Table
          columns={columns}
          data={transactions}
          onRowClick={onRowClick}
          withPagination
          withSorting
          withScrollAffordance
          sticky
          variant="ledger"
        />
        <PortfolioHoldingDetailsModal
          isOpen={isPortfolioTransactionDetailsModalOpen}
          closeModal={onClosePortfolioTransactionDetailsModal}
          holding={selectedHolding}
          portfolioId={portfolioId}
          memberKeys={memberKeys}
        />
      </div>
    );
  });

PortfolioHoldingsTable.displayName = "PortfolioHoldingsTable";

export default PortfolioHoldingsTable;
