"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Pencil, Trash } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { toast } from "sonner";

import CategoryIcon, { categoryIconStyle } from "@/components/ui/CategoryIcon";
import { Table } from "@/components/ui/Table";
import TableCellDefault from "@/components/ui/Table/Cell/TableCellDefault";
import {
  type ColumnDef,
  createColumnHelper,
} from "@/components/ui/Table/features";
import useDeleteCategory from "@/lib/api/category/useDeleteCategory";
import useEditCategory from "@/lib/api/category/useEditCategory";
import { cn } from "@/lib/utils";
import {
  countsAsSpending,
  getCategoryTranslationKey,
  isIncomeCategory,
} from "@/lib/utils/categories";
import { invalidateCategories } from "@/lib/utils/queryInvalidation";

import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip";
import { Text } from "../ui/Typography";
import { CategoryWithUI } from "./types";

// Right while a group is closed, down while it is open: the header button and
// every row's button share this so the two can't point different ways.
const ExpandChevron = ({ expanded }: { expanded: boolean }) =>
  expanded ? (
    <ChevronDown className="size-4" aria-hidden />
  ) : (
    <ChevronRight className="size-4" aria-hidden />
  );

// An icon button with its tooltip. A locked one (a system category's) is
// aria-disabled rather than disabled: it stays focusable and hoverable, so the
// tooltip saying why it does nothing still reaches keyboard and pointer users.
const ActionButton = ({
  label,
  tooltip,
  locked,
  className,
  onClick,
  children,
}: {
  label: string;
  tooltip: string;
  locked: boolean;
  className: string;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <TooltipProvider>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-disabled={locked || undefined}
          className={cn(
            className,
            locked &&
              "cursor-not-allowed opacity-50 hover:bg-transparent hover:text-current active:scale-100",
          )}
          onClick={() => {
            if (!locked) onClick();
          }}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <Text>{tooltip}</Text>
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

interface CategoriesTableProps {
  categories: CategoryWithUI[];
  onEditCategory: (category: CategoryWithUI) => void;
}

const CategoriesTable: React.FC<CategoriesTableProps> = ({
  categories,
  onEditCategory,
}) => {
  const queryClient = useQueryClient();
  const t = useTranslations();
  const useDeleteCategoryMutation = useDeleteCategory();
  const editCategory = useEditCategory();

  // Works on every category, built-in ones included: the choice is the
  // household's own and never changes another household's totals. Switching a
  // parent switches its subcategories with it.
  const onToggleCountsAsSpending = useCallback(
    (categoryKey: CategoryWithUI["categoryKey"], checked: boolean) => {
      editCategory.mutate(
        { categoryKey, countsAsSpending: checked },
        {
          onSuccess: async () => {
            await invalidateCategories(queryClient);
          },
          onError: () => {
            toast.error(t("toast-update-category-error"));
          },
        },
      );
    },
    [editCategory, queryClient, t],
  );

  const categoryName = (category: CategoryWithUI) =>
    category.isSystemCategory
      ? t(getCategoryTranslationKey(category.name))
      : category.name;

  const onDeleteCategory = useCallback(
    (categoryKey: CategoryWithUI["categoryKey"]) => {
      useDeleteCategoryMutation.mutate(
        { categoryKey },
        {
          onSuccess: async () => {
            await invalidateCategories(queryClient);
          },
        },
      );
    },
    [queryClient, useDeleteCategoryMutation],
  );

  const columnHelper = createColumnHelper<CategoryWithUI>();
  const columns: ColumnDef<CategoryWithUI, any>[] = [
    columnHelper.display({
      id: "expander",
      header: (info) => {
        const allExpanded = info.table.getIsAllRowsExpanded();
        return (
          <Button
            variant="ghost"
            aria-label={t(
              allExpanded ? "collapse-all-categories" : "expand-all-categories",
            )}
            onClick={() => info.table.toggleAllRowsExpanded()}
          >
            <ExpandChevron expanded={allExpanded} />
          </Button>
        );
      },
      cell: (info) => {
        if (!info.row.getCanExpand()) return null;
        const expanded = info.row.getIsExpanded();
        return (
          <Button
            variant="ghost"
            aria-expanded={expanded}
            aria-label={t(expanded ? "collapse-category" : "expand-category", {
              name: categoryName(info.row.original),
            })}
            onClick={() => info.row.toggleExpanded()}
          >
            <ExpandChevron expanded={expanded} />
          </Button>
        );
      },
    }),
    columnHelper.accessor("name", {
      header: t("name"),
      cell: (info) => (
        // An inline style, not a `pl-[…]` class: Tailwind only generates
        // classes it finds whole in the source, so one built at runtime has
        // no CSS behind it.
        <div
          style={
            info.row.depth > 0
              ? { paddingLeft: `${info.row.depth * 2}rem` }
              : undefined
          }
        >
          <TableCellDefault
            value={categoryName(info.row.original)}
            className={cn(info.row.depth === 0 && "font-bold")}
          />
        </div>
      ),
    }),
    columnHelper.accessor("bgColor", {
      header: t("color"),
      cell: (info) => (
        <div
          className="size-6 rounded-full"
          style={{ backgroundColor: info.getValue() }}
          title={info.getValue()}
        />
      ),
    }),
    columnHelper.accessor("icon", {
      header: t("icon"),
      cell: (info) => (
        <CategoryIcon
          icon={info.getValue() as any}
          // The pastel colour darkened with `brightness(0.8)` stayed low
          // contrast; the shared helper mixes it toward the foreground ink.
          style={categoryIconStyle(info.row.original.bgColor)}
        />
      ),
    }),
    columnHelper.display({
      header: t("counts-as-spending"),
      id: "countsAsSpending",
      cell: (info) => {
        const parent = info.row.getParentRow()?.original;
        // Income always counts in the cash flow: there is nothing to switch.
        if (isIncomeCategory(info.row.original, parent)) return null;
        // Under a parent that doesn't count, a subcategory never counts either.
        const lockedByParent = parent != null && !countsAsSpending(parent);
        const name = categoryName(info.row.original);
        const control = (
          <Switch
            aria-label={`${t("counts-as-spending")}: ${name}`}
            checked={countsAsSpending(info.row.original, parent)}
            disabled={lockedByParent || editCategory.isPending}
            onCheckedChange={(checked) =>
              onToggleCountsAsSpending(info.row.original.categoryKey, checked)
            }
          />
        );
        if (!lockedByParent) return control;
        return (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>{control}</span>
              </TooltipTrigger>
              <TooltipContent>
                <Text>{t("counts-as-spending-parent-off")}</Text>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        );
      },
    }),
    columnHelper.display({
      header: t("actions"),
      id: "actions",
      cell: (info) => {
        const category = info.row.original;
        const name = categoryName(category);
        const locked = category.isSystemCategory;
        return (
          <div className="flex items-center gap-1">
            <ActionButton
              label={t("edit-category-named", { name })}
              tooltip={t(locked ? "edit-category-system" : "edit-category")}
              locked={locked}
              className="hover:text-info-text"
              onClick={() => onEditCategory(category)}
            >
              <Pencil className="size-4" aria-hidden />
            </ActionButton>
            <ActionButton
              label={t("delete-category-named", { name })}
              tooltip={t(locked ? "delete-category-system" : "delete-category")}
              locked={locked}
              className="hover:text-destructive-text"
              onClick={() => onDeleteCategory(category.categoryKey)}
            >
              <Trash className="size-4" aria-hidden />
            </ActionButton>
          </div>
        );
      },
    }),
  ];

  return (
    <Table
      columns={columns}
      data={categories}
      withExpandableRows
      defaultExpanded
    />
  );
};

export default CategoriesTable;
