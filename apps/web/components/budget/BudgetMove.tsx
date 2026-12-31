"use client";

import {
  type BudgetMoveOption,
  budgetMoveOptions,
  budgetMoveRequest,
  onBudgetReviewExpiry,
  previewBudgetMove,
} from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/MoneyInput";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type {
  GetBudgetTemplateByYearAndMonthResponse,
  TemplateBudget,
} from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import { useMoveBudgetAmount } from "@/lib/api/budget/useMoveBudgetAmount";
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import type { BudgetRow } from "@/lib/budget/rows";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import { formatLocaleNumberInput, parseLocaleNumber } from "@/lib/utils/number";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import { useBudgetMonthReview } from "./useBudgetMonthReview";

type MoveAction = (target: number) => (() => void) | undefined;
const MoveContext = createContext<MoveAction>(() => undefined);

export function useBudgetMove(categoryKey: number) {
  return useContext(MoveContext)(categoryKey);
}

type Props = {
  children: ReactNode;
  data: GetBudgetTemplateByYearAndMonthResponse;
  rows: BudgetRow[];
  totalPlanned?: number;
};

export function BudgetMoveProvider({
  enabled,
  totalPlanned,
  ...props
}: Props & { enabled: boolean }) {
  if (!enabled || totalPlanned === undefined) return props.children;
  return <MonthMoves {...props} totalPlanned={totalPlanned} />;
}

function MonthMoves({
  children,
  data,
  rows,
  totalPlanned,
}: Props & { totalPlanned: number }) {
  const review = useBudgetMonthReview({ data, rows, totalPlanned });
  const t = useTranslations();
  const [target, setTarget] = useState<{ key: number; scope: string } | null>(
    null,
  );
  const [expired, setExpired] = useState(false);
  const expiresAt = review?.expiresAt;
  useEffect(
    () =>
      expiresAt
        ? onBudgetReviewExpiry(expiresAt, () => setExpired(true))
        : undefined,
    [expiresAt],
  );

  const lines = rows.flatMap((group) =>
    group.subRows
      .filter((row) => row.recurrency === 12)
      .map((row) => ({
        categoryKey: row.key,
        name: row.isSystemCategory
          ? t(getCategoryTranslationKey(row.name))
          : row.name,
        planned: row.budgeted,
        spent: row.spent,
        rolledOver: row.rolledOver ?? 0,
      })),
  );
  const options = (key: number) =>
    budgetMoveOptions(lines, key, data.budget.currencyCode);
  const current =
    review?.canEdit && !expired && target?.scope === review.key
      ? options(target.key)
      : [];
  const action: MoveAction = (key) =>
    review?.canEdit && !expired && options(key).length
      ? () => setTarget({ key, scope: review.key })
      : undefined;
  return (
    <MoveContext.Provider value={action}>
      {children}
      {target && (
        <MoveSheet
          options={current}
          budget={data.budget}
          onClose={() => setTarget(null)}
        />
      )}
    </MoveContext.Provider>
  );
}

function MoveSheet({
  options,
  budget,
  onClose,
}: {
  options: BudgetMoveOption[];
  budget: TemplateBudget;
  onClose: () => void;
}) {
  const t = useTranslations("budgetMove");
  const locale = useLocale();
  const format = useFormatCurrency();
  const money = (value: number) => format(value, budget.currencyCode);
  const move = useMoveBudgetAmount(budget);
  const flight = useRef(false);
  const [selection, setSelection] = useState(options[0]?.source.categoryKey);
  const choice = options.find((o) => o.source.categoryKey === selection);
  const [draft, setDraft] = useState<string | null>(null);
  // Never apply the draft to a different source after a background refresh.
  useEffect(() => {
    if (!choice) onClose();
  }, [choice, onClose]);
  if (!choice) return null;
  const text = draft ?? formatLocaleNumberInput(choice.amount, locale);
  const amount = parseLocaleNumber(text, locale);
  const preview = amount === null ? null : previewBudgetMove(choice, amount);

  const save = async () => {
    if (!preview || amount === null || flight.current) return;
    flight.current = true;
    try {
      await move.mutateAsync(
        budgetMoveRequest(choice, amount, budget.periodStartDay ?? 1),
      );
      onClose();
    } catch {
      // The mutation refreshes the month even on a conflict. Show the new default.
      setDraft(null);
    } finally {
      flight.current = false;
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !flight.current) onClose();
      }}
    >
      <SheetContent className="flex flex-col overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("help")}</SheetDescription>
        </SheetHeader>
        <p>
          {t("to")} · <strong>{choice.target.name}</strong>
        </p>
        <div className="space-y-2">
          <label htmlFor="budget-move-from">{t("from")}</label>
          <Select
            value={String(choice.source.categoryKey)}
            disabled={move.isPending}
            onValueChange={(value) => {
              setSelection(Number(value));
              setDraft(null);
            }}
          >
            <SelectTrigger id="budget-move-from" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem
                  key={o.source.categoryKey}
                  value={String(o.source.categoryKey)}
                >
                  {o.source.name} · {money(o.limit)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <label htmlFor="budget-move-amount">{t("amount")}</label>
          <MoneyInput
            id="budget-move-amount"
            currency={budget.currencyCode}
            value={text}
            onChange={(event) => setDraft(event.target.value)}
            disabled={move.isPending}
          />
          <p className="text-muted-foreground text-sm">
            {t("limit")} · {money(choice.limit)}
          </p>
          {!preview && (
            <p role="alert" className="text-destructive-text text-sm">
              {t("invalid")}
            </p>
          )}
        </div>
        {preview && (
          <div role="status" className="space-y-4 border-t pt-4 text-sm">
            {(
              [
                [choice.source.name, preview.sourcePlan, preview.sourceLeft],
                [choice.target.name, preview.targetPlan, preview.targetLeft],
              ] as const
            ).map(([name, plan, left], index) => (
              <div key={index}>
                <strong>{name}</strong>
                <p>
                  {t("plan")} · <span className="font-mono">{money(plan)}</span>
                </p>
                <p>
                  {t("left")} · <span className="font-mono">{money(left)}</span>
                </p>
              </div>
            ))}
          </div>
        )}
        {move.isError && (
          <p role="alert" className="text-destructive-text text-sm">
            {t(
              getApiErrorCode(move.error) === API_ERROR_CODE.CONFLICT
                ? "stale"
                : "failed",
            )}
          </p>
        )}
        <SheetFooter>
          <Button
            type="button"
            disabled={!preview || move.isPending}
            onClick={save}
          >
            {t("submit")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
