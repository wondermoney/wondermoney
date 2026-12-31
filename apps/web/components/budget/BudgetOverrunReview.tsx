"use client";

import {
  type BudgetEditPlan,
  onBudgetReviewExpiry,
} from "@wondermoney/shared/budget-recurrence";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button, buttonVariants } from "@/components/ui/button";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { Link } from "@/components/ui/Link";
import { transactionReportScopeHref } from "@/lib/account/transaction-report-scope";
import { usePlanningReview } from "@/lib/analytics/use-planning-review";
import type {
  GetBudgetTemplateByYearAndMonthResponse,
  TemplateBudget,
} from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import type { BudgetRow, BudgetSubRow } from "@/lib/budget/rows";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

import { AdjustmentLine } from "./AdjustmentLine";
import { BudgetCategoryEditSheet } from "./BudgetCategoryEditSheet";
import { useBudgetMove } from "./BudgetMove";
import { RolloverCarryLine } from "./RolloverCarryLine";
import { useBudgetMonthReview } from "./useBudgetMonthReview";

export function BudgetOverrunReview({
  data,
  rows,
  totalPlanned,
}: {
  data: GetBudgetTemplateByYearAndMonthResponse;
  rows: BudgetRow[];
  totalPlanned: number;
}) {
  const review = useBudgetMonthReview({ data, rows, totalPlanned });
  const { budget } = data;
  const accountKeys = budget.accounts.map((a) => a.accountKey);
  if (!review) return null;
  const { line, over, key, range, expiresAt, canEdit } = review;
  const href = transactionReportScopeHref({
    ...range,
    statuses: [],
    excludeTransfers: true,
    excludeNonSpending: true,
    accountKeys: accountKeys.map(String),
    categoryKeys: [String(line.id)],
    tagKeys: [],
    merchantKeys: [],
  });
  return (
    <Review
      key={`${key}.${line.id}.${canEdit}`}
      scope={key}
      budget={budget}
      row={line.row}
      over={over}
      canEdit={canEdit}
      href={href}
      plan={{
        ...line,
        totalPlanned,
        currency: budget.currencyCode,
        incomes: budget.incomes,
        goals: budget.goalContributions?.amount ?? 0,
        expiresAt,
      }}
    />
  );
}

function Review({
  scope,
  budget,
  row,
  over,
  canEdit,
  href,
  plan,
}: {
  scope: string;
  budget: TemplateBudget;
  row: BudgetSubRow;
  over: number;
  canEdit: boolean;
  href: string;
  plan: BudgetEditPlan;
}) {
  const t = useTranslations();
  const move = useBudgetMove(row.key);
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<{ saved: () => void } | null>(null);
  const [expired, setExpired] = useState(false);
  useEffect(
    () => onBudgetReviewExpiry(plan.expiresAt, () => setExpired(true)),
    [plan.expiresAt],
  );
  const { isDismissed, dismiss } = useDismissibleActivation(
    scope,
    32 * 86_400_000,
  );
  const { card, review } = usePlanningReview(
    "budget_overrun",
    !expired && !isDismissed,
    !!editing,
  );
  // A refresh can replace the underlying plan without closing the existing draft.
  useLayoutEffect(
    () => review.cancel,
    [
      review,
      href,
      row.budgeted,
      row.recurrency,
      row.rolloverEnabled,
      row.adjustment,
      budget.currencyCode,
    ],
  );
  if (expired || isDismissed) return null;

  const name = row.isSystemCategory
    ? t(getCategoryTranslationKey(row.name))
    : row.name;
  const currency = budget.currencyCode;
  return (
    <div ref={card} className="flex items-start gap-2 border-t pt-4 text-sm">
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <CategoryTile size="sm" category={row} />
            <span className="font-medium wrap-anywhere">{name}</span>
            <span className="text-destructive-text">
              {t.rich("budgetPage.amount-over", {
                money: () => (
                  <Amount
                    value={over}
                    currency={currency}
                    className="text-destructive-text"
                  />
                ),
              })}
            </span>
          </div>
          <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
            <span>
              {t("budgetReview.spent")}{" "}
              <Amount value={row.spent} currency={currency} />
            </span>
            <span>
              {t("budgetReview.available")}{" "}
              <Amount
                value={plan.budgeted + plan.rolledOver + plan.adjustment}
                currency={currency}
              />
            </span>
          </div>
          <RolloverCarryLine row={row} currency={currency} />
          <AdjustmentLine row={row} currency={currency} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && move && (
            <Button type="button" variant="outline" onClick={move}>
              {t("budgetMove.title")}
            </Button>
          )}
          {canEdit && (
            <Button
              ref={trigger}
              variant="secondary"
              onClick={() => setEditing({ saved: review.open(plan.expiresAt) })}
            >
              {t("budgetReview.review")}
            </Button>
          )}
          <Link
            className={buttonVariants({ variant: "link", className: "px-0" })}
            href={href}
            onClick={review.transactions}
            prefetch={false}
          >
            {t("budgetReview.spending")}
          </Link>
        </div>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        onClick={() => {
          review.dismiss();
          dismiss();
        }}
      >
        <X aria-hidden />
        <span className="sr-only">{t("budgetReview.dismiss")}</span>
      </Button>
      {canEdit && editing && (
        <BudgetCategoryEditSheet
          open
          onReviewSaved={editing.saved}
          onOpenChange={(open) => {
            if (!open) {
              review.cancel();
              setEditing(null);
            }
          }}
          budgetKey={budget.budgetKey}
          year={budget.year}
          month={budget.month}
          category={{ ...row, subRows: [] }}
          currency={currency}
          review={plan}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        />
      )}
    </div>
  );
}
