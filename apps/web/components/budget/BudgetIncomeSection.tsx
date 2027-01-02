"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  incomePayment,
  leftToPlan,
  monthlyIncomeAmount,
} from "@wondermoney/shared/budget-recurrence";
import { Pencil, Trash, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { LeadStat } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
import { useRouter } from "@/i18n/navigation";
import useAddBudgetIncomes from "@/lib/api/budget/useAddBudgetIncomes";
import {
  useDeleteBudgetIncome,
  useEditBudgetIncome,
} from "@/lib/api/budget/useBudgetIncomeMutations";
import type {
  BudgetIncome,
  GoalContributions,
} from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import { isDemoReadOnlyError, isSaveUnconfirmedError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useWriterForm } from "@/lib/household/useStaysOpen";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";
import { convertRecurrencyIntoMonthsInYear } from "@/lib/utils/recurrency";
import { changesFrom, useSavedValue } from "@/lib/utils/useSavedValue";

import IncomeNewEditDialog, { type IncomeData } from "./IncomeNewEditDialog";

const HEADING_ID = "budget-income-heading";

type PlanProps = {
  incomes: BudgetIncome[];
  /** The month's plan, without what rollover carried in. */
  planned: number;
  /** What the month takes off for goals; nothing in a budget that doesn't count them. */
  goals?: GoalContributions | null;
  currency: SupportedCurrencyCodes;
};

/** Under the month's figure when its plan asks for more than comes in; nothing otherwise. */
export function OverIncomeWarning({
  incomes,
  planned,
  goals,
  currency,
}: PlanProps) {
  const t = useTranslations("budgetIncome");
  const left = leftToPlan(incomes, planned, currency, goals?.amount);
  if (left === null || left >= 0) return null;

  return (
    <p
      role="note"
      className="text-warning-text mt-2 flex items-start gap-2 text-sm"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>
        {t.rich(goals?.amount ? "over-with-goals" : "over", {
          money: () => (
            <Amount value={-left} currency={currency} className="font-mono" />
          ),
        })}{" "}
        <a href={`#${HEADING_ID}`} className="font-medium underline">
          {t("review")}
        </a>
      </span>
    </p>
  );
}

/** How many times a year the income is paid. */
const paymentsPerYear = (income: BudgetIncome) =>
  convertRecurrencyIntoMonthsInYear(income.recurrency);

/** The selected month's recurring income, one-time payments and amount left to plan. */
export function BudgetIncomeSection({
  budgetKey,
  budgetMonth,
  incomes,
  planned,
  goals,
  currency,
}: PlanProps & { budgetKey: number; budgetMonth: number }) {
  const t = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const router = useRouter();
  const notifyIfRateLimited = useRateLimitToast();
  const { canWrite } = useHouseholdWriteAccess();
  const addIncomes = useAddBudgetIncomes();
  const editIncome = useEditBudgetIncome();
  const deleteIncome = useDeleteBudgetIncome();
  // `session` remounts the dialog on every open, so its form starts from the income as it is now.
  const [dialog, setDialog] = useState<{
    open: boolean;
    session: number;
    income?: BudgetIncome;
  }>({ open: false, session: 0 });
  const [deleting, setDeleting] = useState<BudgetIncome | null>(null);
  const showDialog = useWriterForm(dialog.open);
  const showDelete = useWriterForm(deleting !== null);

  const saved = useSavedValue<SavedIncome | null>(null);

  const openDialog = (income?: BudgetIncome) => {
    saved.open(
      income ? savedIncome(editableIncome(income, currency), currency, budgetMonth) : null,
    );
    setDialog(({ session }) => ({ open: true, session: session + 1, income }));
  };

  const monthly = incomes.reduce((sum, { amount }) => sum + amount, 0);
  const left = leftToPlan(incomes, planned, currency, goals?.amount);

  /** Runs a write, refreshes what shows the income, and says how it went. */
  const run = async (write: () => Promise<unknown>, done: string) => {
    try {
      await write();
    } catch (error) {
      if (isSaveUnconfirmedError(error)) {
        // The list behind the dialog comes with the page: read it again, so the income shows if it was saved.
        router.refresh();
        return false;
      }
      if (notifyIfRateLimited(error)) return false;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
      } else {
        toast.error(t("server-error"));
      }
      return false;
    }
    await invalidateBudgets(queryClient, { refresh: () => router.refresh() });
    toast.success(done);
    return true;
  };

  const save = async (data: IncomeData) => {
    const next = savedIncome(data, currency, budgetMonth);
    const incomeKey = dialog.income?.budgetTemplateIncomeKey;
    if (incomeKey === undefined) {
      const income = { ...next.name, ...next.pay };
      return run(
        () => addIncomes.mutateAsync({ budgetKey, incomes: [income] }),
        t("budgetIncome.saved"),
      );
    }
    // Only what the person changed is sent (`useSavedValue`).
    const income = Object.assign(
      {},
      ...Object.values(changesFrom(saved.known, next)),
    );
    if (Object.keys(income).length === 0) return true;
    return run(
      () =>
        saved.save(next, () =>
          editIncome.mutateAsync({ budgetKey, incomeKey, income }),
        ),
      t("budgetIncome.saved"),
    );
  };

  const confirmDelete = async () => {
    const incomeKey = deleting?.budgetTemplateIncomeKey;
    if (incomeKey === undefined) return;
    const deleted = await run(
      () => deleteIncome.mutateAsync({ budgetKey, incomeKey }),
      t("budgetIncome.deleted"),
    );
    if (deleted) setDeleting(null);
  };

  return (
    <Section
      id={HEADING_ID}
      title={t("budgetIncome.title")}
      aside={
        !canWrite ? null : (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 max-sm:min-h-11"
            onClick={() => openDialog()}
          >
            {t("budgetIncome.add")}
          </Button>
        )
      }
    >
      {incomes.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("budgetIncome.empty")}
        </p>
      ) : (
        <>
          <ul className="divide-border divide-y">
            {incomes.map((income, index) => {
              const times = paymentsPerYear(income);
              return (
                <li
                  key={income.budgetTemplateIncomeKey ?? index}
                  className="flex min-h-14 items-center gap-3 py-2 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <span className="text-foreground block truncate font-medium">
                      {income.name}
                    </span>
                    {income.oneTimeMonth != null ? (
                      <span className="text-muted-foreground block text-xs">
                        {t("one-time-income")}
                      </span>
                    ) : times === 12 ? null : (
                      <span className="text-muted-foreground block text-xs">
                        {t.rich("budgetIncome.payment", {
                          times: t("times-per-year", { count: times }),
                          money: () => (
                            <Amount
                              value={incomePayment(
                                income.amount,
                                times,
                                currency,
                              )}
                              currency={currency}
                              className="font-mono"
                            />
                          ),
                        })}
                      </span>
                    )}
                  </div>
                  <Amount
                    value={income.amount}
                    currency={currency}
                    className="shrink-0 font-mono"
                  />
                  {!canWrite ||
                  income.budgetTemplateIncomeKey === undefined ? null : (
                    <div className="flex shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11"
                        aria-label={t("budgetIncome.edit", {
                          name: income.name,
                        })}
                        onClick={() => openDialog(income)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11"
                        aria-label={t("budgetIncome.delete", {
                          name: income.name,
                        })}
                        onClick={() => setDeleting(income)}
                      >
                        <Trash className="size-4" />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-4">
            <LeadStat label={t("budgetIncome.monthly")}>
              <Amount value={monthly} currency={currency} />
            </LeadStat>
            <LeadStat label={t("budgetPage.planned")}>
              <Amount value={planned} currency={currency} />
            </LeadStat>
            {goals && (goals.amount > 0 || goals.unconvertedGoals > 0) ? (
              <LeadStat label={t("budgetGoals.line")}>
                <Amount value={goals.amount} currency={currency} />
              </LeadStat>
            ) : null}
            {left === null ? null : (
              <LeadStat label={t("budgetIncome.left")}>
                <Amount value={left} currency={currency} tone="threshold" />
              </LeadStat>
            )}
          </dl>
          {goals && goals.unconvertedGoals > 0 ? (
            <p role="note" className="text-muted-foreground mt-2 text-sm">
              {t("budgetGoals.unconverted", {
                count: goals.unconvertedGoals,
                currencies: new Intl.ListFormat(locale, {
                  style: "long",
                  type: "conjunction",
                }).format(goals.unconvertedCurrencies),
              })}
            </p>
          ) : null}
        </>
      )}
      <IncomeNewEditDialog
        key={dialog.session}
        currency={currency}
        open={showDialog}
        setOpen={(open) => setDialog((current) => ({ ...current, open }))}
        income={dialog.income && editableIncome(dialog.income, currency)}
        defaultRecurrency="MONTHLY"
        positiveAmount
        onNewIncomeCreated={save}
        onIncomeEdited={save}
      />
      <AlertDialog
        open={showDelete}
        onOpenChange={(open) => {
          if (!open && !deleteIncome.isPending) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("budgetIncome.delete-title", { name: deleting?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("budgetIncome.delete-description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteIncome.isPending}>
              {t("cancel")}
            </AlertDialogCancel>
            <Button
              variant="destructive"
              loading={deleteIncome.isPending}
              onClick={() => void confirmDelete()}
            >
              {t("delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

interface SavedIncome {
  name: { name: string };
  /** The monthly equivalent is worked out of one payment and how often it comes. */
  pay: {
    amount: number;
    isRecurrent: boolean;
    recurrency: IncomeData["recurrency"] | "ONE_TIME";
    oneTimeMonth?: number;
  };
}
const savedIncome = (data: IncomeData, currency: string, budgetMonth: number): SavedIncome => {
  const recurrency = data.recurrency ?? "MONTHLY";
  return {
    name: { name: data.name },
    pay: {
      amount: monthlyIncomeAmount(
        data.amount,
        data.isRecurrent ? convertRecurrencyIntoMonthsInYear(recurrency) : null,
        currency,
      ),
      isRecurrent: data.isRecurrent,
      recurrency: data.isRecurrent ? recurrency : "ONE_TIME",
      ...(!data.isRecurrent && { oneTimeMonth: budgetMonth }),
    },
  };
};

/** An income as its editor takes it: the amount of one payment, not the monthly equivalent. */
const editableIncome = (
  income: BudgetIncome,
  currency: string,
): IncomeData => ({
  id: String(income.budgetTemplateIncomeKey),
  name: income.name,
  amount: incomePayment(income.amount, paymentsPerYear(income), currency),
  isRecurrent: income.oneTimeMonth == null,
  recurrency: income.recurrency as IncomeData["recurrency"],
});
