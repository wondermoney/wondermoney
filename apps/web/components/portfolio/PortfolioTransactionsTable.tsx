"use client";

import { tradeDisplayDate } from "@wondermoney/shared/trade-date";
import { Edit, Filter, MoreHorizontal, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import React, { useCallback, useMemo, useState } from "react";
import type { DateRange } from "react-day-picker";

import { WritersOnly } from "@/components/household/WritersOnly";
import { DateBlock } from "@/components/ui/DateBlock";
import DatePickerRange from "@/components/ui/DatePickerRange";
import { Table } from "@/components/ui/Table";
import TableCellDefault from "@/components/ui/Table/Cell/TableCellDefault";
import { ColumnDef, createColumnHelper } from "@/components/ui/Table/features";
import {
  isStockSplit,
  isTransactionItem,
  type PortfolioTransaction,
  type PortfolioTransactionItem,
} from "@/lib/api/portfolio/portfolioTransactionTypes";
import { useFormatQuantity } from "@/lib/privacy/useFormatQuantity";
import { unitPriceDigits } from "@/lib/utils/unitPriceDigits";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import { FinancialAssetLogo } from "../FinancialAssetLogo";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ComboBoxMulti } from "../ui/combobox-multi";
import { DrawerDialog } from "../ui/dialog-responsive";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../ui/sheet";
import CellNumeric from "../ui/Table/Cell/CellNumeric";
import { Text } from "../ui/Typography";
import PortfolioTransactionDeleteModal from "./PortfolioTransactionDeleteModal";
import PortfolioTransactionEditModal from "./PortfolioTransactionEditModal";

/** An asset the ticker filter offers. */
export interface PortfolioTickerChoice {
  financialAssetKey: number;
  exchange?: string;
  symbol: string;
  logoUrl?: string;
}

interface PortfolioTransactionsTableProps {
  transactions: PortfolioTransaction[];
  withPortfolioFilter?: boolean;
  withTickerFilter?: boolean;
  /**
   * The ticker filter, applied by the API (the page refetches), so it reaches rows not loaded yet.
   * The filter is offered only with `onTickerFilterChange`.
   */
  tickerFilter?: string[];
  onTickerFilterChange?: (tickers: string[]) => void;
  /** All assets ever traded, keyed by asset ID; loaded assets are added as a fallback. */
  tickerChoices?: PortfolioTickerChoice[];
  /** The portfolios to offer by ID; the loaded rows' portfolios when left out. */
  portfolioChoices?: { portfolioKey: number; name: string }[];
  typeFilter?: string[];
  onTypeFilterChange?: (types: string[]) => void;
  portfolioFilter?: string[];
  onPortfolioFilterChange?: (portfolios: string[]) => void;
  /** Rows matching all filters across every page, counted by the API. */
  serverTotal?: number;
  /** False while the API has more pages, so the table keeps its page as rows load. */
  paginationBoundsKnown?: boolean;
  withFilters?: boolean;
  transactionDateRange?: DateRange;
  setTransactionDateRange?: (dateRange?: DateRange) => void;
  footerActions?: React.ReactNode;
  bodyPlaceholder?: React.ReactNode;
  sticky?: boolean;
  withPagination?: boolean;
  pageParamName?: string;
  pageSizeParamName?: string;
}

const NO_TICKERS: string[] = [];

const PortfolioTransactionsTable: React.FC<PortfolioTransactionsTableProps> =
  React.memo(
    ({
      transactions,
      withPortfolioFilter = true,
      withTickerFilter = true,
      tickerFilter = NO_TICKERS,
      onTickerFilterChange,
      tickerChoices,
      portfolioChoices,
      typeFilter = NO_TICKERS,
      onTypeFilterChange,
      portfolioFilter = NO_TICKERS,
      onPortfolioFilterChange,
      serverTotal,
      paginationBoundsKnown = true,
      withFilters = true,
      transactionDateRange,
      setTransactionDateRange,
      footerActions,
      bodyPlaceholder,
      sticky = true,
      withPagination = true,
      pageParamName = "page",
      pageSizeParamName = "size",
    }) => {
      const t = useTranslations();
      const formatCurrency = useFormatCurrency();
      const formatQuantity = useFormatQuantity();

      const transactionTypesOptions = useMemo(
        () => [
          { label: t("buy"), value: "BUY" },
          { label: t("sell"), value: "SELL" },
          { label: t("dividend"), value: "DIVIDEND" },
          { label: t("deposit"), value: "DEPOSIT" },
          { label: t("withdrawal"), value: "WITHDRAWAL" },
          { label: t("offer"), value: "OFFER" },
          { label: t("stock-split"), value: "STOCK_SPLIT" },
        ],
        [t],
      );

      const transactionTypeFilter = typeFilter;
      const transactionTickerFilter = tickerFilter;
      const showTickerFilter =
        withTickerFilter && onTickerFilterChange !== undefined;
      const transactionPortfolioFilter = portfolioFilter;
      const [editingTransaction, setEditingTransaction] =
        useState<PortfolioTransactionItem | null>(null);
      const [deletingTransaction, setDeletingTransaction] =
        useState<PortfolioTransactionItem | null>(null);

      const transactionTickers = useMemo(() => {
        const choices = new Map<number, PortfolioTickerChoice>();
        for (const choice of tickerChoices ?? [])
          choices.set(choice.financialAssetKey, choice);
        for (const row of transactions) {
          const { financialAssetKey, logoUrl, symbol } = row.financialAssetKey;
          if (financialAssetKey && !choices.has(financialAssetKey))
            choices.set(financialAssetKey, {
              financialAssetKey,
              logoUrl,
              symbol,
            });
        }
        return [...choices.values()].sort(
          (a, b) =>
            a.symbol.localeCompare(b.symbol) ||
            a.financialAssetKey - b.financialAssetKey,
        );
      }, [tickerChoices, transactions]);

      const transactionTickersOptions = useMemo(
        () =>
          transactionTickers.map(
            ({ financialAssetKey, symbol, logoUrl, exchange }) => {
              const collides = transactionTickers.some(
                (asset) =>
                  asset.financialAssetKey !== financialAssetKey &&
                  asset.symbol === symbol,
              );
              const label = collides
                ? `${symbol} · ${exchange ?? financialAssetKey}`
                : symbol;
              return {
                label,
                value: String(financialAssetKey),
                customRender: (
                  <div className="flex items-center gap-2">
                    <FinancialAssetLogo symbol={symbol} logoUrl={logoUrl} />
                    <Text>{label.replace("CURRENCY_", "")}</Text>
                  </div>
                ),
              };
            },
          ),
        [transactionTickers],
      );

      const transactionPortfolios = useMemo(
        () =>
          portfolioChoices ?? [
            ...new Map(
              transactions.flatMap((row) =>
                row.portfolioKey
                  ? [[row.portfolioKey.portfolioKey, row.portfolioKey] as const]
                  : [],
              ),
            ).values(),
          ],
        [portfolioChoices, transactions],
      );
      // With several portfolios each row names its own, also when the filter is down to one.
      const namesPortfolio =
        withPortfolioFilter && transactionPortfolios.length > 1;
      const paginationResetKey = JSON.stringify({
        transactionTypeFilter,
        transactionTickerFilter,
        transactionPortfolioFilter,
        transactionDateRange: [
          transactionDateRange?.from?.getTime(),
          transactionDateRange?.to?.getTime(),
        ],
      });

      const onTransactionTypeFilterChange = useCallback(
        (transactionTypes: string[]) => {
          onTypeFilterChange?.(transactionTypes);
        },
        [onTypeFilterChange],
      );

      const onTransactionTickerFilterChange = useCallback(
        (tickers: string[]) => {
          onTickerFilterChange?.(tickers);
        },
        [onTickerFilterChange],
      );

      const onTransactionPortfolioFilterChange = useCallback(
        (portfolios: string[]) => {
          onPortfolioFilterChange?.(
            portfolios.includes("__all__")
              ? []
              : portfolios.filter((p) => p !== "__all__"),
          );
        },
        [onPortfolioFilterChange],
      );

      const dateRangeLabel =
        transactionDateRange?.from || transactionDateRange?.to
          ? undefined
          : t("all-time");
      const onDateRangeFilterChange = useCallback(
        (dateRange: DateRange | undefined) => {
          setTransactionDateRange?.(dateRange);
        },
        [setTransactionDateRange],
      );

      const columnHelper = useMemo(
        () => createColumnHelper<PortfolioTransaction>(),
        [],
      );
      const columns: ColumnDef<PortfolioTransaction, any>[] = useMemo(
        () => [
          columnHelper.accessor("transactionDate", {
            header: t("date"),
            cell: (info) => {
              const day = info.getValue()
                ? new Date(tradeDisplayDate(info.getValue()))
                : null;
              return day && !Number.isNaN(day.getTime()) ? (
                <DateBlock date={day} withYear />
              ) : (
                <span className="text-muted-foreground">—</span>
              );
            },
          }),
          columnHelper.display({
            id: "ticker",
            header: t("ticker"),
            cell: ({ row }) => (
              <div>
                <div className="flex items-center gap-2 sm:gap-3">
                  <FinancialAssetLogo
                    symbol={row.original.financialAssetKey.symbol}
                    logoUrl={row.original.financialAssetKey.logoUrl}
                  />
                  <span className="text-foreground text-sm font-medium">
                    {row.original.financialAssetKey.symbol.replace(
                      "CURRENCY_",
                      "",
                    )}
                  </span>
                </div>
                {/* A phone has no column for the type, the quantity or the portfolio:
                    they go under the name, across the logo's width too. */}
                <div className="text-muted-foreground mt-1 text-xs sm:hidden">
                  <p>
                    {isStockSplit(row.original)
                      ? `${t("stock-split")}, ${row.original.numerator}:${row.original.denominator}`
                      : [
                          t(
                            row.original.financialTransactionTypeKey.name.toLowerCase() as any,
                          ),
                          isTransactionItem(row.original) &&
                          !row.original.financialAssetKey.symbol.startsWith(
                            "CURRENCY_",
                          )
                            ? t("quantity-value", {
                                value: formatQuantity(row.original.quantity),
                              })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                  </p>
                  {namesPortfolio && row.original.portfolioKey ? (
                    <p className="[overflow-wrap:anywhere]">
                      {row.original.portfolioKey.name}
                    </p>
                  ) : null}
                </div>
              </div>
            ),
          }),
          columnHelper.display({
            id: "type",
            header: t("type"),
            cell: ({ row }) =>
              isStockSplit(row.original) ? (
                <Badge
                  variant="secondary"
                  className="bg-muted text-muted-foreground"
                >
                  {t("stock-split")}
                </Badge>
              ) : (
                <TableCellDefault
                  value={t(
                    row.original.financialTransactionTypeKey.name.toLowerCase() as any,
                  )}
                />
              ),
          }),
          columnHelper.display({
            id: "quantity",
            header: () => <div className="text-right">{t("quantity")}</div>,
            cell: ({ row }) =>
              isStockSplit(row.original) ? (
                <CellNumeric className="text-right">
                  {t("split-ratio", {
                    ratio: `${row.original.numerator}:${row.original.denominator}`,
                  })}
                </CellNumeric>
              ) : isTransactionItem(row.original) &&
                (row.original.financialTransactionTypeKey.name === "DEPOSIT" ||
                  row.original.financialTransactionTypeKey.name ===
                    "WITHDRAWAL") ? null : (
                <CellNumeric className="text-right">
                  {isTransactionItem(row.original)
                    ? formatQuantity(row.original.quantity)
                    : null}
                </CellNumeric>
              ),
          }),
          columnHelper.display({
            id: "settlementUnitAmount",
            header: () => <div className="text-right">{t("unit-price")}</div>,
            cell: ({ row }) =>
              isStockSplit(row.original) ? null : isTransactionItem(
                  row.original,
                ) &&
                (row.original.financialTransactionTypeKey.name === "DEPOSIT" ||
                  row.original.financialTransactionTypeKey.name ===
                    "WITHDRAWAL") ? null : (
                <CellNumeric className="text-right">
                  {isTransactionItem(row.original)
                    ? formatCurrency(
                        Number(row.original.settlementUnitAmount),
                        row.original.settlementCurrencyKey.code,
                        unitPriceDigits(
                          Number(row.original.settlementUnitAmount),
                          row.original.settlementCurrencyKey.code,
                        ),
                      )
                    : null}
                </CellNumeric>
              ),
          }),
          columnHelper.display({
            id: "settlementAmount",
            header: () => (
              <div className="text-right">{t("settlement-price")}</div>
            ),
            cell: ({ row }) =>
              isStockSplit(row.original) ? null : (
                <CellNumeric className="text-right">
                  {isTransactionItem(row.original)
                    ? formatCurrency(
                        Number(row.original.settlementAmount),
                        row.original.settlementCurrencyKey.code,
                      )
                    : null}
                </CellNumeric>
              ),
          }),
          columnHelper.display({
            id: "portfolio",
            header: t("portfolio"),
            cell: ({ row }) => (
              <TableCellDefault value={row.original.portfolioKey?.name ?? ""} />
            ),
          }),
          columnHelper.display({
            id: "actions",
            header: () => <span className="sr-only">{t("actions")}</span>,
            cell: ({ row }) =>
              isStockSplit(row.original) ? (
                <span className="text-muted-foreground hidden text-xs sm:inline">
                  {t("automatic-corporate-action")}
                </span>
              ) : (
                <div className="flex justify-end">
                  <WritersOnly>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${t("actions")}, ${row.original.financialAssetKey.symbol.replace("CURRENCY_", "")}`}
                        >
                          <MoreHorizontal className="size-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() =>
                            isTransactionItem(row.original) &&
                            setEditingTransaction(row.original)
                          }
                        >
                          <Edit className="mr-2 size-4" aria-hidden="true" />
                          {t("edit-transaction")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive-text focus:text-destructive-text"
                          onSelect={() =>
                            isTransactionItem(row.original) &&
                            setDeletingTransaction(row.original)
                          }
                        >
                          <Trash2 className="mr-2 size-4" aria-hidden="true" />
                          {t("delete-transaction")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </WritersOnly>
                </div>
              ),
          }),
        ],
        [columnHelper, formatCurrency, formatQuantity, namesPortfolio, t],
      );

      const transactionPortfolioOptions = useMemo(
        () => [
          { label: t("all-portfolios"), value: "__all__" },
          ...transactionPortfolios.map((portfolio) => ({
            label: portfolio.name,
            value: String(portfolio.portfolioKey),
          })),
        ],
        [transactionPortfolios, t],
      );
      const transactionPortfolioDefaultOption = useMemo(
        () =>
          withPortfolioFilter ? undefined : transactionPortfolioOptions[0],
        [withPortfolioFilter, transactionPortfolioOptions],
      );

      const activeFiltersCount = useMemo(
        () =>
          [
            transactionTypeFilter.length > 0,
            transactionTickerFilter.length > 0,
            transactionPortfolioFilter.length > 0,
          ].filter(Boolean).length,
        [
          transactionTypeFilter,
          transactionTickerFilter,
          transactionPortfolioFilter,
        ],
      );

      const activeFilterTags = useMemo(() => {
        const tags: Array<{
          label: string;
          onRemove: () => void;
          type: string;
        }> = [];

        transactionTypeFilter.forEach((typeValue) => {
          const option = transactionTypesOptions.find(
            (opt) => opt.value === typeValue,
          );
          if (option) {
            tags.push({
              label: option.label,
              onRemove: () =>
                onTransactionTypeFilterChange(
                  transactionTypeFilter.filter((t) => t !== typeValue),
                ),
              type: "transaction-type",
            });
          }
        });

        transactionTickerFilter.forEach((tickerValue) => {
          const option = transactionTickersOptions.find(
            (opt) => opt.value === tickerValue,
          );
          if (option) {
            tags.push({
              label: option.label.replace("CURRENCY_", ""),
              onRemove: () =>
                onTransactionTickerFilterChange(
                  transactionTickerFilter.filter((t) => t !== tickerValue),
                ),
              type: "ticker",
            });
          }
        });

        transactionPortfolioFilter.forEach((portfolioValue) => {
          const option = transactionPortfolioOptions.find(
            (opt) => opt.value === portfolioValue,
          );
          if (option) {
            tags.push({
              label: option.label,
              onRemove: () =>
                onTransactionPortfolioFilterChange(
                  transactionPortfolioFilter.filter(
                    (p) => p !== portfolioValue,
                  ),
                ),
              type: "portfolio",
            });
          }
        });

        return tags;
      }, [
        transactionTypeFilter,
        transactionTickerFilter,
        transactionPortfolioFilter,
        transactionTypesOptions,
        transactionTickersOptions,
        transactionPortfolioOptions,
        onTransactionTypeFilterChange,
        onTransactionTickerFilterChange,
        onTransactionPortfolioFilterChange,
      ]);

      const clearAllFilters = useCallback(() => {
        onTransactionTypeFilterChange([]);
        onTransactionTickerFilterChange([]);
        onTransactionPortfolioFilterChange([]);
      }, [
        onTransactionTypeFilterChange,
        onTransactionTickerFilterChange,
        onTransactionPortfolioFilterChange,
      ]);

      const renderFilterControls = () => (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground text-sm font-medium">
              {t("transaction-type")}
            </p>
            <ComboBoxMulti
              className="w-full"
              key={`transaction-type-${transactionTypeFilter.join(",")}`}
              onSelect={(options) =>
                onTransactionTypeFilterChange(
                  options ? options.map((o) => o.value) : [],
                )
              }
              defaultValue={transactionTypeFilter}
              options={transactionTypesOptions}
              withSearch={false}
              closeOnSelect={false}
              placeholder={t("select-transaction-type")}
            />
          </div>
          {showTickerFilter && (
            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground text-sm font-medium">
                {t("ticker")}
              </p>
              <ComboBoxMulti
                className="w-full"
                key={`ticker-${transactionTickerFilter.join(",")}`}
                onSelect={(options) =>
                  onTransactionTickerFilterChange(
                    options ? options.map((o) => o.value) : [],
                  )
                }
                defaultValue={transactionTickerFilter}
                options={transactionTickersOptions}
                withSearch={false}
                closeOnSelect={false}
                placeholder={t("select-ticker")}
              />
            </div>
          )}
          {withPortfolioFilter && (
            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground text-sm font-medium">
                {t("portfolio")}
              </p>
              <ComboBoxMulti
                className="w-full"
                key={`portfolio-${transactionPortfolioFilter.join(",")}`}
                onSelect={(options) =>
                  onTransactionPortfolioFilterChange(
                    options ? options.map((o) => o.value) : [],
                  )
                }
                defaultValue={
                  transactionPortfolioFilter.length > 0
                    ? transactionPortfolioFilter
                    : transactionPortfolioDefaultOption
                      ? [transactionPortfolioDefaultOption.value]
                      : undefined
                }
                options={transactionPortfolioOptions}
                withSearch={false}
                closeOnSelect={false}
                placeholder={t("select-portfolio")}
              />
            </div>
          )}
        </div>
      );

      const renderFilterTrigger = () => (
        <Button
          variant="secondary"
          aria-label={t("filters")}
          className="flex size-11 shrink-0 gap-2 p-0 md:h-10 md:w-auto md:px-4"
        >
          <Filter className="size-4" />
          <span className="hidden md:inline">{t("filters")}</span>
          {activeFiltersCount > 0 && (
            <Badge
              variant="secondary"
              className="h-5 min-w-5 rounded-full px-1.5 text-xs"
            >
              {activeFiltersCount}
            </Badge>
          )}
        </Button>
      );

      const renderActiveFilterTags = (className = "") =>
        activeFilterTags.length > 0 ? (
          <div className={`flex flex-wrap gap-2 ${className}`.trim()}>
            {activeFilterTags.map((tag, index) => (
              <Badge
                key={`${tag.type}-${index}`}
                variant="secondary"
                className="gap-1 pr-1"
              >
                <span className="max-w-50 truncate">{tag.label}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-4 w-4 p-0 hover:bg-transparent"
                  aria-label={t("remove-filter")}
                  onClick={tag.onRemove}
                >
                  <X className="size-3" />
                </Button>
              </Badge>
            ))}
          </div>
        ) : null;

      return (
        <>
          {withFilters && (
            <>
              <div className="sticky top-16 z-10 my-2 hidden flex-col gap-3 md:flex">
                <div className="flex items-center justify-between gap-2">
                  {transactionDateRange && setTransactionDateRange && (
                    <DatePickerRange
                      compactOnMobile
                      onSelect={onDateRangeFilterChange}
                      value={transactionDateRange}
                      displayLabel={dateRangeLabel}
                    />
                  )}
                  <Sheet>
                    <SheetTrigger asChild>{renderFilterTrigger()}</SheetTrigger>
                    <SheetContent
                      side="right"
                      className="flex w-full flex-col sm:max-w-md"
                    >
                      <SheetHeader>
                        <SheetTitle>{t("filters")}</SheetTitle>
                      </SheetHeader>
                      <div className="flex-1 overflow-y-auto py-2">
                        {renderFilterControls()}
                      </div>
                      {activeFiltersCount > 0 && (
                        <SheetFooter className="pt-4">
                          <Button
                            variant="outline"
                            onClick={clearAllFilters}
                            className="w-full"
                          >
                            {t("clear-all")}
                          </Button>
                        </SheetFooter>
                      )}
                    </SheetContent>
                  </Sheet>
                </div>
                {renderActiveFilterTags("hidden md:flex")}
              </div>
              <div className="flex flex-row flex-wrap items-center justify-between gap-2 md:hidden">
                {transactionDateRange && setTransactionDateRange && (
                  <DatePickerRange
                    compactOnMobile
                    onSelect={onDateRangeFilterChange}
                    value={transactionDateRange}
                    displayLabel={dateRangeLabel}
                  />
                )}
                <DrawerDialog
                  title={t("filters")}
                  trigger={renderFilterTrigger()}
                  footer={
                    activeFiltersCount > 0 ? (
                      <Button
                        variant="outline"
                        onClick={clearAllFilters}
                        className="w-full"
                      >
                        {t("clear-all")}
                      </Button>
                    ) : undefined
                  }
                >
                  {renderFilterControls()}
                </DrawerDialog>
              </div>
              {renderActiveFilterTags("md:hidden")}
            </>
          )}
          {bodyPlaceholder ?? (
            // A phone keeps the day, the asset, the amount and the menu.
            <div className="max-sm:[&_:is(th,td)]:px-1.5 max-sm:[&_:is(th,td):is(:nth-child(3),:nth-child(4),:nth-child(5),:nth-child(7))]:hidden">
            <Table
              columns={columns}
              data={transactions}
              withPagination={withPagination}
              pageParamName={pageParamName}
              pageSizeParamName={pageSizeParamName}
              paginationResetKey={paginationResetKey}
              paginationBoundsKnown={paginationBoundsKnown}
              serverTotal={serverTotal}
              withScrollAffordance
              sticky={sticky}
              footerActions={footerActions}
              variant="ledger"
            />
            </div>
          )}
          {editingTransaction && (
            <PortfolioTransactionEditModal
              isOpen={!!editingTransaction}
              closeModal={() => setEditingTransaction(null)}
              data={{
                portfolioId: Number(
                  editingTransaction.portfolioKey.portfolioKey,
                ),
                transactionId: editingTransaction.transactionKey,
                ticker: editingTransaction.financialAssetKey.symbol,
                quantity: editingTransaction.quantity,
                unitPrice: editingTransaction.settlementUnitAmount,
                settlementAmount: editingTransaction.settlementAmount,
                transactionDate: new Date(
                  editingTransaction.transactionDate,
                ).toISOString(),
                financialTransactionTypeId: Number(
                  editingTransaction.financialTransactionTypeKey
                    .financialTransactionTypeKey,
                ),
                settlementCurrencyId: Number(
                  editingTransaction.settlementCurrencyKey.currencyKey,
                ),
                brokerId: editingTransaction.financialBrokerKey
                  ?.financialBrokerKey
                  ? Number(
                      editingTransaction.financialBrokerKey.financialBrokerKey,
                    )
                  : null,
                feeAmount: editingTransaction.feeAmount || null,
                feeCurrencyId: editingTransaction.feeCurrencyKey?.currencyKey
                  ? Number(editingTransaction.feeCurrencyKey.currencyKey)
                  : null,
                originalUnitPrice:
                  editingTransaction.originalUnitAmount || null,
                originalCurrencyId: editingTransaction.originalCurrencyKey
                  ?.currencyKey
                  ? Number(editingTransaction.originalCurrencyKey.currencyKey)
                  : null,
                notes: editingTransaction.notes ?? null,
              }}
            />
          )}
          {deletingTransaction && (
            <PortfolioTransactionDeleteModal
              isOpen={!!deletingTransaction}
              closeModal={() => setDeletingTransaction(null)}
              portfolioId={Number(
                deletingTransaction.portfolioKey.portfolioKey,
              )}
              transactionId={deletingTransaction.transactionKey}
              ticker={deletingTransaction.financialAssetKey.symbol}
            />
          )}
        </>
      );
    },
  );

PortfolioTransactionsTable.displayName = "PortfolioTransactionsTable";

export default PortfolioTransactionsTable;
