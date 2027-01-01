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

import { useBudgetMonthReviewState } from "./useBudgetMonthReview";

const isConflict = (error: unknown) =>
  getApiErrorCode(error) === API_ERROR_CODE.CONFLICT;

type MoveAction = (target: number) => (() => void) | undefined;
const MoveContext = createContext<MoveAction>(() => undefined);

export function useBudgetMove(categoryKey: number) {
  return useContext(MoveContext)(categoryKey);
}

type Target = { key: number; name: string; scope: string };

/**
 * Offers the move to everything inside. `enabled` only withdraws the offer: the page below stays
 * mounted, and so does an open form.
 */
export function BudgetMoveProvider({
  children,
  data,
  rows,
  totalPlanned,
  enabled,
}: {
  children: ReactNode;
  data: GetBudgetTemplateByYearAndMonthResponse;
  rows: BudgetRow[];
  totalPlanned?: number;
  enabled: boolean;
}) {
  const { concealed, settled, review } = useBudgetMonthReviewState({
    data,
    rows,
    totalPlanned,
  });
  const t = useTranslations();
  const [target, setTarget] = useState<Target | null>(null);
  const [expired, setExpired] = useState<number | null>(null);
  const expiresAt = review?.expiresAt;
  useEffect(
    () =>
      expiresAt
        ? onBudgetReviewExpiry(expiresAt, () => setExpired(expiresAt))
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
        adjustment: row.adjustment ?? 0,
      })),
  );
  // Someone made a viewer keeps the form they have open: the refused save says why.
  const editable =
    review && (review.canEdit || target) && review.expiresAt !== expired
      ? review
      : null;
  const options = (key: number) =>
    editable ? budgetMoveOptions(lines, key, data.budget.currencyCode) : [];
  // Losing the right to see this plan closes the form. Changed figures never do: the form says
  // what happened.
  if (target && (concealed || (review && review.key !== target.scope)))
    setTarget(null);
  const action: MoveAction = (key) => {
    const name = options(key)[0]?.target.name;
    if (!enabled || !settled || !editable?.canEdit || name === undefined)
      return;
    return () => setTarget({ key, name, scope: editable.key });
  };
  return (
    <MoveContext.Provider value={action}>
      {children}
      {target && (
        <MoveSheet
          name={target.name}
          options={options(target.key)}
          budget={data.budget}
          onClose={() => setTarget(null)}
        />
      )}
    </MoveContext.Provider>
  );
}

function MoveSheet({
  name,
  options,
  budget,
  onClose,
}: {
  name: string;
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
  // A refresh can drop the chosen source. The person picks the next one, never the form.
  const choice = options.find((o) => o.source.categoryKey === selection);
  const [draft, setDraft] = useState<string | null>(null);
  const text =
    draft ?? (choice ? formatLocaleNumberInput(choice.amount, locale) : "");
  const amount = parseLocaleNumber(text, locale);
  const preview =
    choice && amount !== null ? previewBudgetMove(choice, amount) : null;
  const outcome = move.isError
    ? isConflict(move.error)
      ? "stale"
      : "failed"
    : (move.data ?? "moved");
  // A lost move can still arrive after the month was read without it, and the page then shows it.
  const isPlanAsSent =
    options[0]?.target.planned === move.variables?.request.target.planned;
  const failure =
    outcome === "moved"
      ? null
      : outcome === "notMoved" && !isPlanAsSent
        ? "failed"
        : outcome;
  // After a failure that isn't a conflict the move may still have been saved, so "gone", which
  // says nothing was moved, never replaces it.
  const notice = move.isPending
    ? null
    : choice || failure === "failed"
      ? failure
      : options.length
        ? "stale"
        : "gone";

  const save = async () => {
    if (!choice || !preview || amount === null || flight.current) return;
    flight.current = true;
    try {
      const outcome = await move.mutateAsync({
        request: budgetMoveRequest(choice, amount, budget.periodStartDay ?? 1),
        sourcePlan: preview.sourcePlan,
        targetPlan: preview.targetPlan,
      });
      if (outcome === "moved") onClose();
      if (outcome === "stale") setDraft(null);
    } catch (error) {
      // On a conflict the figures the amount was typed for are gone. Show the new default.
      if (isConflict(error)) setDraft(null);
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
          {t("to")} · <strong>{name}</strong>
        </p>
        {options.length > 0 && (
          <div className="space-y-2">
            <label htmlFor="budget-move-from">{t("from")}</label>
            <Select
              value={choice ? String(choice.source.categoryKey) : ""}
              disabled={move.isPending}
              onValueChange={(value) => {
                setSelection(Number(value));
                setDraft(null);
              }}
            >
              <SelectTrigger id="budget-move-from" className="w-full">
                <SelectValue placeholder={t("choose")} />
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
        )}
        {choice && (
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
        )}
        {choice && preview && (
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
        {notice && (
          <p role="alert" className="text-destructive-text text-sm">
            {t(notice)}
          </p>
        )}
        {options.length > 0 && (
          <SheetFooter>
            <Button
              type="button"
              disabled={!preview || move.isPending}
              onClick={save}
            >
              {t("submit")}
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
