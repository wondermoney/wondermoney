"use client";

import { isOverPlan } from "@wondermoney/shared/budget-recurrence";
import { Ellipsis, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import React, { CSSProperties, useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { Amount } from "@/components/ui/Amount";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { Measure } from "@/components/ui/Measure";
import { Table } from "@/components/ui/Table";
import {
  type ColumnDef,
  createColumnHelper,
  Row,
} from "@/components/ui/Table/features";
import { Text } from "@/components/ui/Typography";
import { Budget } from "@/lib/api/budget/useBudgets";
import useDeleteBudgetCategory from "@/lib/api/budget/useDeleteBudgetCategory";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { isUnplanned } from "@/lib/budget/overview";
import type { BudgetRow, BudgetSubRow } from "@/lib/budget/rows";
import { cn } from "@/lib/utils";
import {
  getBudgetRowProgress,
  getBudgetRowRemaining,
  getMonthlyAvailableValue,
  getMonthlyBudgetedValue,
} from "@/lib/utils/budget";
import { convertMonthlyAmountToAnuallizedMonthlyAmount } from "@/lib/utils/recurrency";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatShare } from "@/lib/utils/useFormatShare";
import { useBreakpoint } from "@/lib/utils/useTailwindBreakpoints";

import { getCategoryTranslationKey } from "../../lib/utils/categories";
import { SupportedCurrencyCodes } from "../../lib/utils/currencySymbol";
import { Button } from "../ui/button";
import CellNumeric from "../ui/Table/Cell/CellNumeric";
import TableCellDefault from "../ui/Table/Cell/TableCellDefault";
import { AdjustmentLine } from "./AdjustmentLine";
import { BudgetCategoryActionsMenu } from "./BudgetCategoryActionsMenu";
import { ExpandButton } from "./ExpandButton";
import { MeasureKey } from "./MeasureKey";
import { RolloverCarryLine } from "./RolloverCarryLine";

export type { BudgetRow } from "@/lib/budget/rows";

type LineProps = Pick<
  BudgetTableProps,
  "budgetKey" | "year" | "month" | "currency" | "noActions" | "carriedFrom"
> & {
  onDelete: (row: BudgetSubRow) => void;
  onEditing: (open: boolean) => void;
};

const tileOf = (row: BudgetSubRow) => ({
  name: row.name,
  icon: row.icon,
  bgColor: row.bgColor,
  textColor: row.textColor,
});

/** Spending against the plan plus what rollover carried in, and its share. */
function SpentBar({
  row,
  currency,
  className,
}: {
  row: BudgetSubRow;
  currency: SupportedCurrencyCodes;
  className?: string;
}) {
  const t = useTranslations();
  const formatShare = useFormatShare();
  const formatCurrency = useFormatCurrency();
  const available = getMonthlyAvailableValue(row);
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Measure
        className="flex-1"
        spent={row.spent}
        planned={available}
        label={t("budgetPage.measure-label", {
          name: row.isSystemCategory
            ? t(getCategoryTranslationKey(row.name))
            : row.name,
          spent: formatCurrency(row.spent, currency),
          available: formatCurrency(available, currency),
        })}
      />
      <span className="text-muted-foreground w-12 text-right font-mono text-sm">
        {formatShare(getBudgetRowProgress(row))}
      </span>
    </div>
  );
}

/**
 * What the row has left. An overspend carries a warning glyph beside its red
 * ink and sign, and the words for a screen reader: colour never says it alone.
 */
function Left({
  row,
  currency,
}: {
  row: BudgetSubRow;
  currency: SupportedCurrencyCodes;
}) {
  const t = useTranslations();
  const remaining = getBudgetRowRemaining(row, currency);
  return (
    <span className="shrink-0 font-mono whitespace-nowrap">
      {remaining < 0 ? (
        <>
          <TriangleAlert
            className="text-destructive-text mr-1 inline size-3.5 align-[-0.125em]"
            aria-hidden="true"
          />
          <span className="sr-only">{t("over-budget")}</span>
        </>
      ) : null}
      <Amount value={remaining} currency={currency} tone="threshold" />
    </span>
  );
}

/** One category on a phone: its bar, and spent of planned under it. */
function MobileLine({
  row,
  child = false,
  index,
  budgetKey,
  year,
  month,
  currency,
  noActions,
  carriedFrom,
  onDelete,
  onEditing,
}: LineProps & { row: BudgetSubRow; child?: boolean; index: number }) {
  const t = useTranslations();
  return (
    <div className="flex items-start gap-3 py-3">
      <CategoryTile
        category={tileOf(row)}
        size={child ? "sm" : "default"}
        index={index}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <span
            className={cn(
              "text-foreground min-w-0 truncate",
              !child && "font-medium",
            )}
          >
            {row.isSystemCategory
              ? t(getCategoryTranslationKey(row.name))
              : row.name}
          </span>
          <Left row={row} currency={currency} />
        </div>
        <SpentBar row={row} currency={currency} />
        <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-2 text-xs">
          <span>
            {t.rich("budgetPage.spent-of", {
              spent: () => (
                <Amount
                  value={row.spent}
                  currency={currency}
                  className="font-mono"
                />
              ),
              planned: () => (
                <Amount
                  value={getMonthlyBudgetedValue(row)}
                  currency={currency}
                  className="font-mono"
                />
              ),
            })}
          </span>
          <RolloverCarryLine
            row={row}
            currency={currency}
            carriedFrom={carriedFrom}
          />
          <AdjustmentLine row={row} currency={currency} />
          {child && (row.recurrency ?? 12) !== 12 ? (
            <span>{t("times-per-year", { count: row.recurrency ?? 12 })}</span>
          ) : null}
        </div>
      </div>
      {child && !noActions ? (
        <BudgetCategoryActionsMenu
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="-my-2 size-11 shrink-0"
              data-testid="budget-category-menu"
              aria-label={t("actions")}
            >
              <Ellipsis className="size-4" />
            </Button>
          }
          align="end"
          category={row as any}
          budgetKey={budgetKey}
          year={year}
          month={month}
          currency={currency}
          onDelete={() => onDelete(row)}
          onEditing={onEditing}
        />
      ) : null}
    </div>
  );
}

function MobileBudgetCategoriesList({
  data,
  ...line
}: LineProps & { data: BudgetRow[] }) {
  const t = useTranslations();
  if (data.length === 0)
    return (
      <p className="text-muted-foreground text-sm md:hidden">
        {t("table-empty-state")}
      </p>
    );

  return (
    <ul className="divide-border divide-y md:hidden">
      {data.map((parent, index) => (
        <li key={parent.key}>
          <MobileLine row={parent} index={index} {...line} />
          {parent.subRows.length > 0 ? (
            <ul className="mb-2 pl-6">
              {parent.subRows.map((row) => (
                <li key={row.key}>
                  <MobileLine row={row} child index={index} {...line} />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The categories with nothing planned, carried or spent, out of the table's
 * way. Showing them puts them back in it, where a plan can be set.
 */
function UnplannedCategories({
  rows,
  shown,
  onToggle,
}: {
  rows: BudgetRow[];
  shown: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations();
  return (
    <div className="mt-6 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-foreground text-sm font-medium">
          {t("budgetPage.no-plan")}
          <span className="text-muted-foreground ml-3 font-normal">
            {t("budgetPage.no-plan-count", { count: rows.length })}
          </span>
        </h3>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 max-sm:min-h-11"
          aria-pressed={shown}
          onClick={onToggle}
        >
          {t(shown ? "budgetPage.no-plan-hide" : "budgetPage.no-plan-show")}
        </Button>
      </div>
      {shown ? null : (
        <ul className="flex flex-wrap gap-2">
          {rows.map((row, index) => (
            <li
              key={row.key}
              className="border-border flex items-center gap-2 rounded-lg border py-2 pr-3 pl-2 text-sm"
            >
              <CategoryTile category={tileOf(row)} size="sm" index={index} />
              {row.isSystemCategory
                ? t(getCategoryTranslationKey(row.name))
                : row.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface BudgetTableProps {
  budgetKey: Budget["budgetKey"];
  budget: BudgetRow[];
  year: number;
  month: number;
  currency: SupportedCurrencyCodes;
  noActions?: boolean;
  /** The year before, when the rows cover a whole year and not a month. */
  carriedFrom?: number;
}

const BudgetTable: React.FC<BudgetTableProps> = React.memo(
  ({
    budget,
    budgetKey,
    year,
    month,
    currency,
    noActions: withoutActions = false,
    carriedFrom,
  }) => {
    // The edit sheet is part of its menu, so the menus stay while one is open.
    const [editing, setEditing] = useState(false);
    const noActions = withoutActions && !editing;
    const t = useTranslations();
    const notifyIfRateLimited = useRateLimitToast();
    const [data, setData] = useState(budget);
    const isDesktop = useBreakpoint("md");
    const [showUnplanned, setShowUnplanned] = useState(false);
    // Take the new budget when the prop changes (adjusted during render).
    const [prevBudget, setPrevBudget] = useState(budget);
    if (budget !== prevBudget) {
      setPrevBudget(budget);
      setData(budget);
    }

    // Only the mutation function is stable. A new callback would rebuild the desktop
    // action column and unmount its sheet as soon as editing starts.
    const { mutate: deleteCategory } = useDeleteBudgetCategory();

    const onDeleteRow = useCallback(
      ({ key: categoryKey }: BudgetSubRow) => {
        deleteCategory(
          { categoryKey, budgetKey, year, month },
          {
            onSuccess: () => {
              setData((old) =>
                old.map((row) => ({
                  ...row,
                  subRows: row.subRows.filter(
                    (child) => child.key !== categoryKey,
                  ),
                })),
              );
            },
            onError: (error) => {
              if (notifyIfRateLimited(error)) return;
              if (isDemoReadOnlyError(error)) {
                toast.error(t("demo-read-only-title"), {
                  description: t("demo-read-only-description"),
                  duration: 9000,
                });
                return;
              }

              toast.error(t("server-error"));
            },
          },
        );
      },
      [
        budgetKey,
        year,
        month,
        deleteCategory,
        notifyIfRateLimited,
        t,
      ],
    );

    // With no plan anywhere there is nothing to set aside: every row shows.
    const unplanned = useMemo(() => {
      const rows = data.filter(isUnplanned);
      return rows.length < data.length ? rows : [];
    }, [data]);
    const visible = useMemo(
      () =>
        showUnplanned || unplanned.length === 0
          ? data
          : data.filter((row) => !isUnplanned(row)),
      [data, showUnplanned, unplanned],
    );
    const hasOver = data.some((row) =>
      [row, ...row.subRows].some((line) =>
        isOverPlan(line.spent, getMonthlyAvailableValue(line), currency),
      ),
    );
    const columnHelper = useMemo(() => createColumnHelper<BudgetRow>(), []);

    // Memoize columns to prevent unnecessary table re-renders
    // https://github.com/TanStack/table/issues/4382#issuecomment-1801830220
    const columns: ColumnDef<BudgetRow, any>[] = useMemo(
      () => [
        columnHelper.display({
          id: "expander", // Make sure it has an ID
          size: 50,
          header: (info) => (
            <ExpandButton
              expanded={info.table.getIsAllRowsExpanded()}
              onClick={info.table.getToggleAllRowsExpandedHandler()}
              size={isDesktop ? "default" : "xs"}
            />
          ),
          cell: (info) => {
            return (
              <div className={info.row.depth === 1 ? "pl-2" : ""}>
                {info.row.getCanExpand() ? (
                  <ExpandButton
                    expanded={info.row.getIsExpanded()}
                    category={info.row.original}
                    onClick={info.row.getToggleExpandedHandler()}
                    size={isDesktop ? "default" : "xs"}
                  />
                ) : null}
              </div>
            );
          },
          maxSize: isDesktop ? 60 : 48,
        }),
        columnHelper.accessor("name", {
          header: t("category"),
          cell: ({ row, getValue }) => {
            return (
              <div
                className={cn(
                  "flex items-center gap-3",
                  row.depth > 0 && "pl-3",
                )}
              >
                <CategoryTile
                  category={tileOf(row.original)}
                  size={row.depth === 0 ? "default" : "sm"}
                  index={row.index}
                />
                <span
                  className={cn(
                    "text-foreground flex flex-col text-sm",
                    row.depth === 0 && "font-medium",
                  )}
                >
                  {row.original.isSystemCategory
                    ? t(getCategoryTranslationKey(getValue()))
                    : getValue()}
                  {row.depth > 0 && (row.original.recurrency ?? 12) !== 12 ? (
                    <span className="text-muted-foreground text-xs">
                      {t("times-per-year", {
                        count: row.original.recurrency ?? 12,
                      })}
                    </span>
                  ) : null}
                </span>
              </div>
            );
          },
        }),
        columnHelper.display({
          id: "measure",
          header: () => (
            <div className="whitespace-nowrap">
              {t("budgetPage.measure-header")}
            </div>
          ),
          size: 260,
          cell: ({ row }) => (
            <SpentBar
              row={row.original}
              currency={currency}
              className="w-full min-w-40"
            />
          ),
        }),
        columnHelper.accessor("spent", {
          header: () => (
            <div className="text-right">
              {t("budgetPage.spent")}
            </div>
          ),
          cell: ({ getValue }) => (
            <CellNumeric>
              <Amount value={getValue()} currency={currency} />
            </CellNumeric>
          ),
        }),
        columnHelper.accessor("budgeted", {
          header: () => (
            <div className="text-right">
              {t("budgetPage.planned")}
            </div>
          ),
          cell: ({ row, getValue }) => (
            <CellNumeric className="flex-col items-end gap-0.5">
              <Amount
                value={convertMonthlyAmountToAnuallizedMonthlyAmount(
                  getValue(),
                  row.original.recurrency,
                )}
                currency={currency}
              />
              <RolloverCarryLine
                row={row.original}
                currency={currency}
                carriedFrom={carriedFrom}
              />
              <AdjustmentLine row={row.original} currency={currency} />
            </CellNumeric>
          ),
        }),
        columnHelper.display({
          id: "remaining",
          header: () => (
            <div className="text-right whitespace-nowrap">
              {t("budgetPage.left")}
            </div>
          ),
          cell: ({ row }) => (
            <CellNumeric className={cn(row.depth === 0 && "font-medium")}>
              <Left row={row.original} currency={currency} />
            </CellNumeric>
          ),
        }),
        // Conditionally include actions column
        ...(!noActions
          ? [
              columnHelper.display({
                id: "actions",
                size: 65,
                cell: ({ row }) =>
                  row.depth > 0 && (
                    <BudgetCategoryActionsMenu
                      trigger={
                        <button
                          type="button"
                          data-testid="budget-category-menu"
                          aria-label={t("actions")}
                          className="hover:bg-muted focus-visible:ring-ring -m-2 inline-flex size-8 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <Ellipsis className="text-foreground size-4" />
                        </button>
                      }
                      category={row.original}
                      budgetKey={budgetKey}
                      year={year}
                      month={month}
                      currency={currency}
                      onDelete={() => onDeleteRow(row.original)}
                      onEditing={setEditing}
                    />
                  ),
              }),
            ]
          : []),
      ],
      [
        columnHelper,
        t,
        isDesktop,
        onDeleteRow,
        noActions,
        budgetKey,
        year,
        month,
        currency,
        carriedFrom,
      ],
    );

    return (
      <>
        <div className="hidden md:block">
          <Table
            columns={columns}
            data={visible}
            meta={{
              getRowStyles: (_row: Row<BudgetRow>): CSSProperties => ({
                height: 64,
              }),
            }}
            withScrollAffordance
            withExpandableRows
            defaultExpanded={false}
            variant="ledger"
          />
        </div>
        <MobileBudgetCategoriesList
          data={visible}
          budgetKey={budgetKey}
          year={year}
          month={month}
          currency={currency}
          noActions={noActions}
          carriedFrom={carriedFrom}
          onDelete={onDeleteRow}
          onEditing={setEditing}
        />
        {hasOver ? <MeasureKey className="mt-4" /> : null}
        {unplanned.length > 0 ? (
          <UnplannedCategories
            rows={unplanned}
            shown={showUnplanned}
            onToggle={() => setShowUnplanned((shown) => !shown)}
          />
        ) : null}
      </>
    );
  },
);

BudgetTable.displayName = "BudgetTable";

export default BudgetTable;
