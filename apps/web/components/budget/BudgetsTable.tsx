"use client";

import { isOverPlan, zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";
import { MoreHorizontal, Pencil, PieChart, Trash } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { memo, useCallback, useMemo, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Progress } from "@/components/ui/progress";
import { Table } from "@/components/ui/Table";
import CellNumeric from "@/components/ui/Table/Cell/CellNumeric";
import {
  type ColumnDef,
  createColumnHelper,
  type Row,
} from "@/components/ui/Table/features";
import { Text } from "@/components/ui/Typography";
import { useRouter } from "@/i18n/navigation";
import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import { cn } from "@/lib/utils";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
  shareOf,
} from "@/lib/utils/budget";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useFormatShare } from "@/lib/utils/useFormatShare";
import { useBreakpoint } from "@/lib/utils/useTailwindBreakpoints";

import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import BudgetDeleteModal from "./BudgetDeleteModal";
import BudgetEditModal from "./BudgetEditModal";
import { PersonalBudgetLabel } from "./PersonalBudgetLabel";

interface BudgetsTableProps {
  budgets: BudgetFull[];
}

/**
 * How many budgeted lines a budget actually carries: a leaf category where a
 * parent has children, the parent itself where it has none. `categories`
 * arrives as the union of parent aggregates and their children, so counting
 * the raw array would double-count every parent.
 */
const countBudgetedCategories = (budget: BudgetFull) =>
  convertBudgetTemplatesIntoRows(budget.categories).reduce(
    (total, row) => total + (row.subRows.length > 0 ? row.subRows.length : 1),
    0,
  );

/** Stored income amounts are already the monthly-equivalent value the wizard
 *  submitted (see `lib/budget/wizard/income.ts`), so recurrency must not be
 *  applied again here. */
const monthlyIncomeOf = (budget: BudgetFull) =>
  budget.incomes.reduce((total, income) => total + income.amount, 0);

const BudgetsTable: React.FC<BudgetsTableProps> = memo(({ budgets }) => {
  const t = useTranslations();
  const formatShare = useFormatShare();
  const formatCurrency = useFormatCurrency();
  const locale = useLocale();
  const router = useRouter();
  const isDesktop = useBreakpoint("md");

  const [budgetData, setBudgetData] = useState<{
    name: BudgetFull["name"] | null;
    key: BudgetFull["budgetKey"] | null;
    rolloverCarriesOverspend?: BudgetFull["rolloverCarriesOverspend"];
    periodStartDay?: BudgetFull["periodStartDay"];
  }>({ name: null, key: null });

  const [editBudgetModalIsOpen, setEditBudgetModalIsOpen] = useState(false);
  const editBudgetCloseModal = () => {
    setEditBudgetModalIsOpen(false);
    setBudgetData({ name: null, key: null });
  };
  const editBudgetOpenModal = useCallback(
    (rowIndex: number) => {
      const { name, budgetKey, rolloverCarriesOverspend, periodStartDay } =
        budgets[rowIndex];
      setBudgetData({
        name,
        key: budgetKey,
        rolloverCarriesOverspend,
        periodStartDay,
      });
      setEditBudgetModalIsOpen(true);
    },
    [budgets],
  );

  const [deleteBudgetModalIsOpen, setDeleteBudgetModalIsOpen] = useState(false);
  const deleteBudgetCloseModal = () => {
    setDeleteBudgetModalIsOpen(false);
    setBudgetData({ name: null, key: null });
  };
  const deleteBudgetOpenModal = useCallback(
    (rowIndex: number) => {
      const { name, budgetKey } = budgets[rowIndex];
      setBudgetData({ name, key: budgetKey });
      setDeleteBudgetModalIsOpen(true);
    },
    [budgets],
  );

  const columnHelper = useMemo(() => createColumnHelper<BudgetFull>(), []);

  // Memoize budget stats calculations to prevent recalculation on every render
  // This was causing N budgets × 2 columns = 2N expensive calculations per render
  const budgetStats = useMemo(
    () =>
      budgets.map((budget) => {
        const rows = convertBudgetTemplatesIntoRows(budget.categories);
        const { totalPlanned, totalAvailable, totalSpent } =
          calculatePlannedAndSpentValue(rows, budget.currencyCode);
        // Spent against what the month may spend: plan plus rollover.
        const progress = shareOf(totalSpent, totalAvailable);

        return {
          totalSpent,
          totalBudgeted: totalPlanned,
          remaining: zeroIfUnshown(
            totalAvailable - totalSpent,
            budget.currencyCode,
          ),
          progress,
          isOverBudget: isOverPlan(
            totalSpent,
            totalAvailable,
            budget.currencyCode,
          ),
        };
      }),
    [budgets],
  );

  // The wizard never asks for a name, so every budget it creates is called the
  // same thing. Two of them side by side were two identical rows and clicking
  // one was a coin flip. This is the secondary line that tells them apart: the
  // income streams the household typed in (the only free text the flow
  // collects), the money those add up to per month, how many category lines
  // the budget carries, and the accounts it watches. `month`/`year` are
  // deliberately absent — the API only ever returns budgets that have a
  // template for the *current* month, so the period is identical on every row
  // and would be noise, not a distinction.
  const rowMetadata = useMemo(() => {
    const parts = budgets.map((budget) => {
      const facts: string[] = [];

      if (budget.incomes.length > 0) {
        facts.push(
          t("budget-row-income-summary", {
            amount: formatCurrency(
              monthlyIncomeOf(budget),
              budget.currencyCode,
            ),
            sources: budget.incomes.map((income) => income.name).join(", "),
          }),
        );
      }

      facts.push(
        t("budget-row-category-count", {
          count: countBudgetedCategories(budget),
        }),
      );

      if (budget.accounts.length === 1) {
        facts.push(budget.accounts[0].accountName ?? t("unknown"));
      } else if (budget.accounts.length > 1) {
        facts.push(
          t("budget-row-account-count", { count: budget.accounts.length }),
        );
      }

      return facts;
    });

    // Answer the wizard identically twice and the two budgets really are the
    // same object twice over — no amount of derived metadata separates them.
    // Only then is the budget's own identifier worth the space: it is already
    // what the row navigates to, and an honest identifier beats two rows the
    // user cannot choose between.
    const signatures = budgets.map((budget, index) =>
      JSON.stringify([budget.name, ...parts[index]]),
    );
    const occurrences = signatures.reduce(
      (counts, signature) =>
        counts.set(signature, (counts.get(signature) ?? 0) + 1),
      new Map<string, number>(),
    );

    return budgets.map((budget, index) =>
      (occurrences.get(signatures[index]) ?? 0) > 1
        ? [
            ...parts[index],
            t("budget-row-identifier", { id: String(budget.budgetKey) }),
          ]
        : parts[index],
    );
  }, [budgets, formatCurrency, t]);

  // Memoize columns to prevent unnecessary table re-renders
  // https://github.com/TanStack/table/issues/4382#issuecomment-1801830220
  const desktopColumns: ColumnDef<BudgetFull, any>[] = useMemo(
    () => [
      columnHelper.display({
        id: "planned",
        header: () => (
          <div className="text-right">{t("budgetPage.planned")}</div>
        ),
        cell: ({ row }) => (
          <CellNumeric className="text-right whitespace-nowrap">
            <Amount
              value={budgetStats[row.index].totalBudgeted}
              currency={row.original.currencyCode}
            />
          </CellNumeric>
        ),
      }),
      columnHelper.display({
        id: "left",
        header: () => (
          <div className="text-right">{t("budgetPage.left")}</div>
        ),
        cell: ({ row }) => (
          <CellNumeric className="text-right font-medium whitespace-nowrap">
            <Amount
              value={budgetStats[row.index].remaining}
              currency={row.original.currencyCode}
              tone="threshold"
            />
          </CellNumeric>
        ),
      }),
      columnHelper.display({
        id: "actions",
        enableHiding: false,
        cell: ({ cell }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="ml-auto flex size-8 p-0">
                <span className="sr-only">{t("open-menu")}</span>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                className="flex items-center gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  editBudgetOpenModal(cell.row.index);
                }}
              >
                <Pencil className="text-foreground size-4" /> {t("edit")}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive-text flex items-center gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteBudgetOpenModal(cell.row.index);
                }}
              >
                <Trash className="size-4" /> {t("delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      }),
    ],
    [columnHelper, t, budgetStats, editBudgetOpenModal, deleteBudgetOpenModal],
  );

  const columns: ColumnDef<BudgetFull, any>[] = useMemo(
    () => [
      columnHelper.accessor("name", {
        header: t("budgetPage.budget"),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="bg-primary/10 text-primary hidden size-9 shrink-0 items-center justify-center rounded-lg sm:flex"
            >
              <PieChart className="size-4.5" />
            </span>
          <div className="flex max-w-40 min-w-0 flex-col gap-1 sm:max-w-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Text
                variant="smallText"
                className="text-foreground block truncate font-medium"
              >
                {row.original.name}
              </Text>
              <PersonalBudgetLabel budget={row.original} />
            </div>
            <Text
              variant="smallText"
              className="text-muted-foreground block truncate text-xs"
              title={rowMetadata[row.index].join("\n")}
            >
              {/* Facts set apart by space, not joined with middle dots
                  ("A · B · C" is template punctuation); the tooltip lists
                  them one per line. */}
              {rowMetadata[row.index].map((fact, index) => (
                <span key={index} className={index > 0 ? "ml-3" : undefined}>
                  {fact}
                </span>
              ))}
            </Text>
          </div>
          </div>
        ),
      }),
      columnHelper.display({
        header: t("budgetPage.spent"),
        id: "progress",
        size: isDesktop ? 320 : 170,
        cell: ({ row }) => {
          const {
            progress,
            isOverBudget,
            remaining,
            totalSpent,
            totalBudgeted,
          } = budgetStats[row.index];

          // At 0% this was an empty grey track with `0%` floated off to its
          // right — a full-width hairline sitting between the name and the
          // figures, which is the shape this system uses for a divider. It
          // measured nothing, so it now says what it knows in words instead.
          // A surplus carried in can be spent without a plan: it has a share.
          if (totalBudgeted <= 0 && progress === null) {
            return (
              <Text
                variant="smallText"
                className="text-muted-foreground block whitespace-nowrap"
              >
                {t("budget-row-nothing-budgeted")}
              </Text>
            );
          }

          // A carried overspend used the plan up: there is no share to print,
          // so the words take its place under a full bar.
          if (progress === null && isOverBudget) {
            return (
              <div className="flex flex-col gap-1">
                <Progress
                  aria-hidden="true"
                  value={100}
                  className="bg-border h-2 rounded"
                  indicatorClassName="bg-destructive"
                />
                <Text
                  variant="smallText"
                  className="text-destructive-text block whitespace-nowrap"
                >
                  {t("over-budget")}
                </Text>
              </div>
            );
          }

          if (totalSpent === 0) {
            return (
              <Text
                variant="smallText"
                className="text-muted-foreground block whitespace-nowrap"
              >
                {t("budget-row-nothing-spent")}
              </Text>
            );
          }

          // Empty for a net refund, also when there is no share to print.
          const progressCapped = Math.min(
            Math.max((progress ?? 0) * 100, 0),
            100,
          );
          return (
            <>
            <div className="flex items-center gap-2">
              {/* The bar restates the percentage beside it, so it is hidden
                  from the accessibility tree rather than announced twice as an
                  unnamed progressbar. */}
              <Progress
                aria-hidden="true"
                value={progressCapped}
                className="bg-border h-2 flex-1 rounded"
                indicatorClassName={
                  isOverBudget ? "bg-destructive" : "bg-chart-1"
                }
              />
              <CellNumeric
                className={cn(
                  "w-12 text-right whitespace-nowrap",
                  isOverBudget && "text-destructive-text",
                )}
              >
                {formatShare(progress)}
                {/* Over budget was carried by the red fill alone. The figure
                    passing 100% is the visible non-colour cue; this is the
                    audible one. */}
                {isOverBudget ? (
                  <span className="sr-only">{t("over-budget")}</span>
                ) : null}
              </CellNumeric>
            </div>
            {/* A phone has no column for what is left. */}
            {isDesktop ? null : (
              <span className="text-muted-foreground mt-1 block text-right text-xs">
                {t.rich(
                  isOverBudget
                    ? "budgetPage.amount-over"
                    : "budgetPage.amount-left",
                  {
                    money: () => (
                      <Amount
                        value={Math.abs(remaining)}
                        currency={row.original.currencyCode}
                        className="font-mono"
                      />
                    ),
                  },
                )}
              </span>
            )}
            </>
          );
        },
      }),
      ...(isDesktop ? desktopColumns : []),
    ],
    [
      formatShare,
      columnHelper,
      t,
      budgetStats,
      rowMetadata,
      isDesktop,
      desktopColumns,
    ],
  );

  const onRowClick = (row: Row<BudgetFull>) => {
    // The budget month today is in, which the budget's start day decides: the
    // API lists each budget in it.
    const { budgetKey, year, month } = row.original;
    router.push(`/budgets/${budgetKey}/${year}/${month}`);
  };

  return (
    <>
      <Table
        columns={columns}
        data={budgets}
        onRowClick={onRowClick}
        variant="ledger"
      />
      {budgetData.key && budgetData.name && (
        <>
          <BudgetEditModal
            // A fresh form per budget and per saved state: the form reads its
            // values only when it mounts.
            key={`${budgetData.key}-${budgetData.name}-${budgetData.rolloverCarriesOverspend}-${budgetData.periodStartDay}`}
            isOpen={editBudgetModalIsOpen}
            onOpenChange={setEditBudgetModalIsOpen}
            budgetName={budgetData.name}
            budgetKey={budgetData.key}
            rolloverCarriesOverspend={budgetData.rolloverCarriesOverspend}
            periodStartDay={budgetData.periodStartDay}
          />
          <BudgetDeleteModal
            isOpen={deleteBudgetModalIsOpen}
            closeModal={deleteBudgetCloseModal}
            budgetName={budgetData.name}
            budgetKey={budgetData.key}
          />
        </>
      )}
    </>
  );
});

BudgetsTable.displayName = "BudgetsTable";

export default BudgetsTable;
