"use client";

import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import React, { Fragment, useCallback, useMemo, useState } from "react";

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
import type { TopMover } from "@/lib/api/portfolio/usePortfolioTopMovers";
import { isUnvaluedCertificate } from "@/lib/portfolio/holding-detail-summary";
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

const cannotBeValued = (holding: PortfolioHolding) =>
  isUnvaluedCertificate({
    currentValue: holding.currentValue,
    symbol: holding.financialAssetSymbol,
  });

/** No value is on its way: the row says so itself, and its other cells wait for nothing. */
const willNotBeValued = (holding: PortfolioHolding) =>
  holding.symbolUnrecognised === true || cannotBeValued(holding);

// Gains are a delta against cost, so they keep their colour — but through
// the shared helper rather than a third private copy of the same ternary.
const getFinancialColor = getDeltaClassName;

interface PortfolioHoldingsTableProps {
  transactions: PortfolioHolding[];
  portfolioId?: string;
  /** The overview's member filter, for the combined view's holding totals. */
  memberKeys?: readonly string[];
  /**
   * The table of a portfolio's own page: what each position weighs, how it
   * moved over the period, what it has made and what it is worth. Prices and
   * the rest are one row click away, and side by side on
   * the full holdings page, which `PortfolioPositions` links to.
   */
  overview?: {
    /** Each asset's colour in the allocation bar above, by symbol. */
    colors?: ReadonlyMap<string, string>;
    /** How each asset moved over the period, by symbol. */
    moves: ReadonlyMap<string, TopMover>;
    periodLabel: string;
  };
}

const PortfolioHoldingsTable: React.FC<PortfolioHoldingsTableProps> =
  React.memo(({ transactions, portfolioId, memberKeys, overview }) => {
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
          header: t("portfolio-overview.asset"),
          cell: (info) => (
            <div
              className={cn(
                "flex items-center gap-3",
                (info.row.original.isInvalid ||
                  info.row.original.quantity < 0) &&
                  "text-warning-text rounded-md px-2 py-1",
              )}
            >
              <FinancialAssetLogo
                symbol={info.getValue()}
                logoUrl={info.row.original.financialAssetLogoUrl}
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-foreground text-sm font-medium">
                  {info.getValue().replace("CURRENCY_", "")}
                </span>
                <span className="text-muted-foreground max-w-24 max-[359px]:max-w-16 truncate sm:max-w-48 text-xs">
                  {info.row.original.financialAssetName}
                </span>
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
            <div className="text-right">
              {t("value")}
            </div>
          ),
          cell: (info) =>
            info.row.original.financialAssetType.toLowerCase() ===
            "cash" ? null : (
              <CellNumeric>
                {info.getValue() != null
                  ? formatCurrency(info.getValue(), info.row.original.currency)
                  : cannotBeValued(info.row.original)
                    ? t("portfolio-certificate-not-valued")
                    : info.row.original.symbolUnrecognised
                      ? NOT_VALUED
                      : t("portfolio-holdings-value-pending")}
              </CellNumeric>
            ),
        }),
        columnHelper.accessor("unrealizedGains", {
          header: () => (
            <div className="text-right">
              {t("gain-loss")}
            </div>
          ),
          cell: (info) => {
            const gains = info.getValue();
            const gainsPercent = info.row.original.unrealizedGainsPercentage;
            if (gains == null)
              return (
                <CellNumeric className="text-muted-foreground text-right">
                  {willNotBeValued(info.row.original) ||
                  costIsUnknown(info.row.original)
                    ? NOT_VALUED
                    : t("portfolio-holdings-gains-pending")}
                </CellNumeric>
              );
            return (
              <CellNumeric
                className={cn(
                  "flex flex-col items-end text-right",
                  getFinancialColor(gains),
                )}
              >
                <Amount
                  value={gains}
                  currency={info.row.original.currency}
                  tone="delta"
                  signed
                />
                {gainsPercent != null && (
                  <span className="text-xs">
                    {formatPercentage(gainsPercent / 100, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                      signDisplay: "exceptZero",
                    })}
                  </span>
                )}
              </CellNumeric>
            );
          },
        }),
        columnHelper.accessor("allocation", {
          header: t("weight"),
          cell: (info) => (
            <div className="flex items-center gap-4">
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
                  {willNotBeValued(info.row.original)
                    ? NOT_VALUED
                    : t("portfolio-holdings-allocation-pending")}
                </span>
              )}
            </div>
          ),
        }),
        columnHelper.accessor("quantity", {
          header: () => (
            <div className="text-right">{t("quantity")}</div>
          ),
          cell: (info) =>
            info.row.original.financialAssetType.toLowerCase() ===
            "cash" ? null : (
              <TableCellDefault
                value={formatQuantity(info.getValue(), {
                  maximumFractionDigits: 6,
                })}
                className="block text-right font-mono"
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
            <div className="text-right">
              {t("average-price")}
            </div>
          ),
          cell: (info) =>
            info.row.original.financialAssetType.toLowerCase() ===
            "cash" ? null : costIsUnknown(info.row.original) ? (
              <CellNumeric className="text-muted-foreground text-right">
                {NOT_VALUED}
              </CellNumeric>
            ) : (
              <CellNumeric>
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
            <div className="text-right">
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
              <CellNumeric>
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
              <CellNumeric>
                <SymbolUnrecognisedMarker />
              </CellNumeric>
            ) : (
              <CellNumeric className="text-muted-foreground text-right">
                {t("portfolio-holdings-price-pending")}
              </CellNumeric>
            ),
        }),
        columnHelper.accessor("realizedGains", {
          header: () => (
            <div className="text-right whitespace-nowrap">
              {t("holdings-realized-gains")}
            </div>
          ),
          cell: (info) => (
            <CellNumeric className="text-right whitespace-nowrap">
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

    // The overview's columns: the same cells where they are the same figure.
    const overviewColumns: ColumnDef<PortfolioHolding, any>[] = useMemo(() => {
      if (!overview) return columns;
      const { colors, moves, periodLabel } = overview;
      // "Gewinn/Verlust" is wider than its figures: on a phone it may break
      // after the slash, so the value beside it stays on the screen.
      const right = (label: string) => (
        <div className="text-right sm:whitespace-nowrap">
          {label.split("/").map((part, index) => (
            <Fragment key={part}>
              {index > 0 ? (
                <>
                  /<wbr />
                </>
              ) : null}
              {part}
            </Fragment>
          ))}
        </div>
      );
      const isCash = (holding: PortfolioHolding) =>
        holding.financialAssetType.toLowerCase() === "cash";
      const percent = (value: number) =>
        formatPercentage(value / 100, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
          signDisplay: "exceptZero",
        });
      /** An amount over its percentage, both in the gain's colour. */
      const gain = (
        amount: number,
        share: number | null | undefined,
        currency: string,
      ) => (
        <div className="flex flex-col items-end whitespace-nowrap">
          <Amount
            value={amount}
            currency={currency}
            tone="delta"
            signed
            className="font-mono text-sm"
          />
          {share == null ? null : (
            <span className={cn("font-mono text-xs", getFinancialColor(share))}>
              {percent(share)}
            </span>
          )}
        </div>
      );
      const pending = (label: string) => (
        <CellNumeric className="text-muted-foreground text-right text-xs">
          {label}
        </CellNumeric>
      );
      const asset = columns[0];

      return [
        {
          ...asset,
          cell: (info: any) => (
            <div className="flex items-center gap-3">
              {colors ? (
                <span
                  aria-hidden="true"
                  className="size-3 shrink-0 rounded-sm"
                  style={{
                    backgroundColor:
                      colors.get(info.row.original.financialAssetSymbol) ??
                      "transparent",
                  }}
                />
              ) : null}
              {(asset.cell as (info: any) => React.ReactNode)(info)}
            </div>
          ),
        } as ColumnDef<PortfolioHolding, any>,
        columnHelper.accessor("allocation", {
          header: () => right(t("weight")),
          cell: (info) =>
            info.getValue() != null ? (
              <CellNumeric className="text-right">
                {formatPercentage(Number(info.getValue()) / 100, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
              </CellNumeric>
            ) : (
              pending(
                willNotBeValued(info.row.original)
                  ? NOT_VALUED
                  : t("portfolio-holdings-allocation-pending"),
              )
            ),
        }),
        columnHelper.accessor("quantity", {
          header: () => right(t("quantity")),
          cell: (info) =>
            isCash(info.row.original) ? null : (
              <CellNumeric className="text-right">
                {formatQuantity(info.getValue(), { maximumFractionDigits: 6 })}
              </CellNumeric>
            ),
        }),
        // The API measures moves only between holdings: with fewer than two
        // there are none, and no column to show them in.
        ...(moves.size > 0
          ? [
              columnHelper.display({
                id: "move",
                header: () =>
                  right(
                    t("portfolio-overview.price-change", {
                      period: periodLabel,
                    }),
                  ),
                cell: (info) => {
                  const move = moves.get(
                    info.row.original.financialAssetSymbol,
                  );
                  // Only the price's own move: applied to today's value it
                  // is not what a position bought during the period made.
                  return move ? (
                    <CellNumeric
                      className={cn(
                        "text-right",
                        getFinancialColor(move.change),
                      )}
                    >
                      {percent(move.change)}
                    </CellNumeric>
                  ) : (
                    pending(NOT_VALUED)
                  );
                },
              }),
            ]
          : []),
        columnHelper.accessor("unrealizedGains", {
          header: () => right(t("gain-loss")),
          cell: (info) => {
            const holding = info.row.original;
            const value = info.getValue();
            return value == null
              ? pending(
                  willNotBeValued(holding) || costIsUnknown(holding)
                    ? NOT_VALUED
                    : t("portfolio-holdings-gains-pending"),
                )
              : gain(
                  value,
                  holding.unrealizedGainsPercentage,
                  holding.currency,
                );
          },
        }),
        columnHelper.accessor("currentValue", {
          header: () => right(t("value")),
          cell: (info) => {
            const holding = info.row.original;
            const value = info.getValue();
            if (value == null)
              return holding.symbolUnrecognised ? (
                <div className="flex justify-end">
                  <SymbolUnrecognisedMarker />
                </div>
              ) : (
                pending(
                  t(
                    cannotBeValued(holding)
                      ? "portfolio-certificate-not-valued"
                      : "portfolio-holdings-value-pending",
                  ),
                )
              );
            return (
              <CellNumeric className="flex items-center justify-end gap-2 text-right font-medium whitespace-nowrap">
                {holding.priceStale ? <StalePriceMarker /> : null}
                <Amount value={value} currency={holding.currency} />
              </CellNumeric>
            );
          },
        }),
      ];
    }, [columnHelper, columns, formatPercentage, formatQuantity, overview, t]);

    // Largest first, in step with the bar the overview draws above the table.
    const rows = useMemo(
      () =>
        overview
          ? transactions.toSorted(
              (a, b) => (b.currentValue ?? -1) - (a.currentValue ?? -1),
            )
          : transactions,
      [overview, transactions],
    );

    return (
      <div
        className={cn(
          // A phone has room for the asset, its gain and its value; the rest
          // is in the row's own details.
          "max-sm:[&_:is(th,td)]:px-1.5",
          overview
            ? "max-sm:[&_:is(th,td):nth-child(n+2):nth-last-child(n+3)]:hidden"
            : "max-sm:[&_:is(th,td):nth-child(n+4)]:hidden",
        )}
      >
        {readinessNote ? (
          <div className="pb-3">
            <p className="text-muted-foreground text-xs leading-5">
              {readinessNote}
            </p>
          </div>
        ) : null}
        {costCompleteness?.isComplete === false ? (
          <div className="pb-3">
            <UnconvertedAmountsNotice
              completeness={costCompleteness}
              className="text-xs leading-5"
            />
          </div>
        ) : null}
        <Table
          columns={overview ? overviewColumns : columns}
          data={rows}
          onRowClick={onRowClick}
          withPagination={!overview || transactions.length > 10}
          withSorting
          withScrollAffordance={!overview}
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
