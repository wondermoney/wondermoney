"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  monthlyIncomeAmount,
  roundToCurrency,
} from "@wondermoney/shared/budget-recurrence";
import { exactSum } from "@wondermoney/shared/decimal";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  CalculatorAccountBridge,
  useCalculatorHandoffReview,
} from "@/components/calculator-handoff/CalculatorAccountBridge";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import DataLoadError from "@/components/ui/DataLoadError";
import { Label } from "@/components/ui/Label";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { SegmentedRadioGroup } from "@/components/ui/radio";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import useAccounts from "@/lib/api/account/useAccounts";
import useAddBudgetCategory from "@/lib/api/budget/useAddBudgetCategory";
import useAddBudgetIncomes, {
  type BudgetIncomeInput,
} from "@/lib/api/budget/useAddBudgetIncomes";
import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import { getBudgetTemplateByYearAndMonth } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import useCreateBudget from "@/lib/api/budget/useCreateBudget";
import useEditBudgetCategory from "@/lib/api/budget/useEditBudgetCategory";
import useCategories from "@/lib/api/category/useCategories";
import { isDemoReadOnlyError, isSaveUnconfirmedError } from "@/lib/api/errors";
import {
  BUDGET_VISIBILITIES,
  type BudgetVisibility,
  budgetVisibilityOf,
  isPersonalBudget,
} from "@/lib/budget/visibility";
import {
  budgetIncomeTotals,
  proposeReplacedIncomes,
  replaceableBudgetIncomes,
} from "@/lib/calculator-handoff/budget-incomes";
import {
  CALCULATOR_HANDOFF_RECURRENCIES,
  type CalculatorBudgetHandoffPayload,
  type CalculatorHandoffCategoryKey,
  type CalculatorHandoffIncomeKey,
  type CalculatorHandoffItemKey,
  calculatorHandoffMonthlyEquivalent,
  type CalculatorHandoffRecurrency,
  resolveSuggestedCategoryKey,
} from "@/lib/calculator-handoff/schema";
import {
  getBudgetableCategories,
  getCategoryDisplayName,
} from "@/lib/utils/categories";
import { parseLocaleNumber } from "@/lib/utils/number";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";
import { convertRecurrencyIntoMonthsInYear } from "@/lib/utils/recurrency";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

const NEW_BUDGET_VALUE = "__new__";
/** An income's choice in an existing budget: added beside its incomes, or replacing one (its key). */
const ADD_INCOME_VALUE = "__add__";
const MAX_BUDGET_AMOUNT = 999_999_999;

// Keep the calculator's number until the person edits it. Changing budgets
// reformats that proposal, but never rewrites what the person typed.
function budgetInput(value: number | string, currency: string) {
  return typeof value === "number" ? roundToCurrency(value, currency) : value;
}

function parseBudgetAmount(
  value: number | string,
  locale: string,
  currency: string,
): null | number {
  const input = budgetInput(value, currency);
  const amount = typeof input === "number" ? input : parseLocaleNumber(input, locale);
  if (amount === null || amount <= 0 || amount > MAX_BUDGET_AMOUNT) return null;
  return amount === roundToCurrency(amount, currency) ? amount : null;
}

interface BudgetHandoffItemToSave {
  amount: number;
  categoryKey: number;
  recurrency: CalculatorHandoffRecurrency;
}

interface BudgetHandoffSave {
  budgetKey: number | null;
  year: number;
  month: number;
  items: BudgetHandoffItemToSave[];
  incomes: BudgetIncomeInput[];
  incomesSaved: boolean;
  existingKeys?: ReadonlySet<number>;
  savedCategoryKeys: Set<number>;
}

interface EditableBudgetHandoffRow {
  readonly id: CalculatorHandoffItemKey;
  readonly suggestedCategory: CalculatorHandoffCategoryKey;
  selected: boolean;
  amount: number | string;
  recurrency: CalculatorHandoffRecurrency;
  categoryKey: string;
  categoryTouched: boolean;
}

interface EditableBudgetHandoffIncome {
  readonly id: CalculatorHandoffIncomeKey;
  selected: boolean;
  amount: number | string;
  recurrency: CalculatorHandoffRecurrency;
}

interface CalculatorBudgetHandoffReviewProps {
  readonly handoff: CalculatorBudgetHandoffPayload;
  readonly budgets: BudgetFull[];
}

export function CalculatorBudgetHandoffReview({
  handoff,
  budgets,
}: CalculatorBudgetHandoffReviewProps) {
  const t = useTranslations();
  const locale = useLocale();
  const { finish, result } = useCalculatorHandoffReview();
  const queryClient = useQueryClient();
  const formatCurrency = useFormatCurrency();
  const accounts = useAccounts();

  const { data: categoriesData, isLoading: isLoadingCategories } =
    useCategories();
  const createBudget = useCreateBudget();
  const addBudgetCategory = useAddBudgetCategory();
  const addBudgetIncomes = useAddBudgetIncomes();
  const editBudgetCategory = useEditBudgetCategory();

  const categories = useMemo(
    () => categoriesData?.categories ?? [],
    [categoriesData],
  );
  const selectableCategories = useMemo(
    () => getBudgetableCategories(categories),
    [categories],
  );

  const hasIncomes = (handoff.incomes?.length ?? 0) > 0;
  // Spending items go to the first budget. A salary is personal: it goes to the person's own
  // personal budget in the calculator's currency, never to a budget the household shares, and
  // without one to a new personal budget. They can still pick any budget themselves.
  const [targetBudgetValue, setTargetBudgetValue] = useState<string>(() => {
    const proposed = hasIncomes
      ? budgets.find(
          (budget) =>
            isPersonalBudget(budget) &&
            budget.currencyCode === handoff.currency,
        )
      : budgets[0];
    return proposed ? String(proposed.budgetKey) : NEW_BUDGET_VALUE;
  });
  const [rows, setRows] = useState<EditableBudgetHandoffRow[]>(() =>
    handoff.items.map((item) => ({
      amount: item.amount,
      categoryKey: "",
      categoryTouched: false,
      id: item.id,
      recurrency: item.recurrency,
      selected: true,
      suggestedCategory: item.suggestedCategory,
    })),
  );
  const [incomeRows, setIncomeRows] = useState<EditableBudgetHandoffIncome[]>(
    () =>
      (handoff.incomes ?? []).map((income) => ({
        amount: income.amount,
        id: income.id,
        recurrency: income.recurrency,
        selected: true,
      })),
  );
  // What each income does in each budget the person looked at, once they chose it themselves:
  // `ADD_INCOME_VALUE` or the key of the income it replaces. Unchosen, the proposal stands.
  const [incomeChoices, setIncomeChoices] = useState<
    Record<string, Partial<Record<CalculatorHandoffIncomeKey, string>>>
  >({});
  // Fixed once the budget exists. A salary is personal, so a budget made for incomes starts personal.
  const [visibility, setVisibility] = useState<BudgetVisibility>(() =>
    hasIncomes ? "personal" : "household",
  );
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const [partialSave, setPartialSave] = useState<BudgetHandoffSave | null>(
    null,
  );
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [showValidation, setShowValidation] = useState(false);

  const selectedBudget = useMemo(
    () =>
      targetBudgetValue === NEW_BUDGET_VALUE
        ? null
        : (budgets.find(
            (budget) => String(budget.budgetKey) === targetBudgetValue,
          ) ?? null),
    [budgets, targetBudgetValue],
  );

  const currencyCode =
    selectedBudget?.currencyCode ??
    accounts.data?.currencyCode ??
    handoff.currency;
  const needsBudgetCurrency =
    selectedBudget === null && partialSave === null && !accounts.data;
  const cannotConfirmCurrency =
    needsBudgetCurrency && (accounts.isPending || accounts.isError);

  const resolvedRows = useMemo(
    () =>
      rows.map((row) => {
        if (row.categoryTouched || row.categoryKey || categories.length === 0) {
          return row;
        }
        const matchedKey = resolveSuggestedCategoryKey(
          row.suggestedCategory,
          categories,
        );
        return matchedKey !== null
          ? { ...row, categoryKey: String(matchedKey) }
          : row;
      }),
    [categories, rows],
  );

  const existingCategoryByKey = useMemo(() => {
    const map = new Map<number, number>();
    if (!selectedBudget) return map;
    for (const category of selectedBudget.categories) {
      map.set(category.category_key, category.category_budgeted_amount);
    }
    return map;
  }, [selectedBudget]);

  // The chosen budget's incomes a handoff income can replace, oldest first, and the one each
  // handoff income most likely is (a wizard-made budget's "Salary"), so a salary is not counted twice.
  const budgetIncomes = useMemo(
    () => selectedBudget?.incomes ?? [],
    [selectedBudget],
  );
  const replaceableIncomes = useMemo(
    () => replaceableBudgetIncomes(budgetIncomes),
    [budgetIncomes],
  );
  const proposedReplacements = useMemo(
    () =>
      proposeReplacedIncomes(
        (handoff.incomes ?? []).map((income) => income.id),
        budgetIncomes,
      ),
    [budgetIncomes, handoff.incomes],
  );

  /** The choice shown for an income: the person's own for this budget, else the proposal. */
  const incomeChoiceOf = (id: CalculatorHandoffIncomeKey): string => {
    const chosen = incomeChoices[targetBudgetValue]?.[id];
    if (chosen !== undefined) return chosen;
    const proposed = proposedReplacements[id];
    return proposed === undefined ? ADD_INCOME_VALUE : String(proposed);
  };

  /** The key of the chosen budget's income an income replaces, or undefined when it is added. */
  const replacedIncomeKeyOf = (
    id: CalculatorHandoffIncomeKey,
  ): number | undefined => {
    if (!selectedBudget) return undefined;
    const key = Number(incomeChoiceOf(id));
    return replaceableIncomes.some(
      (income) => income.budgetTemplateIncomeKey === key,
    )
      ? key
      : undefined;
  };

  const rowValidations = useMemo(() => {
    const selectedCategoryCounts = new Map<string, number>();
    for (const row of resolvedRows) {
      if (!row.selected || !row.categoryKey) continue;
      selectedCategoryCounts.set(
        row.categoryKey,
        (selectedCategoryCounts.get(row.categoryKey) ?? 0) + 1,
      );
    }

    return resolvedRows.map((row) => {
      if (!row.selected) {
        return {
          amount: null,
          amountError: null as string | null,
          categoryError: null as string | null,
        };
      }
      const validAmount = parseBudgetAmount(row.amount, locale, currencyCode);
      const amountError =
        validAmount !== null ? null : t("invalid-amount");

      let categoryError: string | null = null;
      if (!row.categoryKey) {
        categoryError = t("calculatorHandoff.categoryRequired");
      } else if ((selectedCategoryCounts.get(row.categoryKey) ?? 0) > 1) {
        categoryError = t("calculatorHandoff.duplicateCategory");
      }

      return {
        amount: validAmount,
        amountError,
        categoryError,
      };
    });
  }, [currencyCode, locale, resolvedRows, t]);

  const monthlyIncomes = useMemo(
    () =>
      incomeRows.map((row) => {
        if (!row.selected) return null;
        const amount = parseBudgetAmount(row.amount, locale, currencyCode);
        if (amount === null) return null;
        const monthly = monthlyIncomeAmount(
          amount,
          convertRecurrencyIntoMonthsInYear(row.recurrency),
          currencyCode,
        );
        return monthly > 0 ? monthly : null;
      }),
    [currencyCode, incomeRows, locale],
  );

  // Two incomes cannot replace the same one.
  const replacedKeyCounts = new Map<number, number>();
  for (const row of incomeRows) {
    const key = row.selected ? replacedIncomeKeyOf(row.id) : undefined;
    if (key !== undefined) {
      replacedKeyCounts.set(key, (replacedKeyCounts.get(key) ?? 0) + 1);
    }
  }
  const replacesTaken = (row: EditableBudgetHandoffIncome) => {
    const key = row.selected ? replacedIncomeKeyOf(row.id) : undefined;
    return key !== undefined && (replacedKeyCounts.get(key) ?? 0) > 1;
  };

  const selectedCount =
    resolvedRows.filter((row) => row.selected).length +
    incomeRows.filter((row) => row.selected).length;
  const hasErrors =
    rowValidations.some(
      (entry) => entry.amountError !== null || entry.categoryError !== null,
    ) ||
    incomeRows.some(
      (row, index) =>
        (row.selected && monthlyIncomes[index] === null) || replacesTaken(row),
    );

  // Spending is saved by payment. Spread the yearly total once, since
  // adding rounded monthly previews would overstate two ¥90 bills by ¥1.
  const annualSpending = exactSum(
    resolvedRows.map((row, index) =>
      (rowValidations[index].amount ?? 0) *
      convertRecurrencyIntoMonthsInYear(row.recurrency),
    ),
  );
  const totalMonthlyImpact = calculatorHandoffMonthlyEquivalent(
    annualSpending,
    "ANNUALLY",
    currencyCode,
  );
  const totalMonthlyIncome = exactSum(monthlyIncomes.map((amount) => amount ?? 0));

  const updateIncome = (
    id: CalculatorHandoffIncomeKey,
    patch: Partial<EditableBudgetHandoffIncome>,
  ) => {
    setIncomeRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const chooseIncome = (id: CalculatorHandoffIncomeKey, choice: string) => {
    setIncomeChoices((current) => ({
      ...current,
      [targetBudgetValue]: { ...current[targetBudgetValue], [id]: choice },
    }));
  };

  const updateRow = (
    id: CalculatorHandoffItemKey,
    patch: Partial<EditableBudgetHandoffRow>,
  ) => {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const handleDiscard = async () => {
    setIsDiscarding(true);
    await finish("discarded", "/budgets");
  };

  // Save the same monthly equivalent used in the preview, alongside the payment frequency.
  // In an existing budget, an income names the one it replaces; a new budget has none to replace.
  const incomesToSave: BudgetIncomeInput[] = incomeRows.flatMap(
    (row, index) => {
      const amount = monthlyIncomes[index];
      if (!row.selected || amount === null || amount === undefined) return [];
      const replaceIncomeKey = replacedIncomeKeyOf(row.id);
      return [
        {
          amount,
          isRecurrent: true,
          name: t(`calculatorHandoff.incomes.${row.id}`),
          recurrency: row.recurrency,
          ...(replaceIncomeKey === undefined ? {} : { replaceIncomeKey }),
        },
      ];
    },
  );

  // The chosen budget's monthly income now and after saving, so a doubled salary shows before it
  // is saved.
  const incomeTotals =
    selectedBudget && budgetIncomes.length > 0 && incomeRows.length > 0
      ? budgetIncomeTotals(budgetIncomes, incomesToSave)
      : null;

  const handleSave = async () => {
    setShowValidation(true);
    if (
      saving.current ||
      cannotConfirmCurrency ||
      (!partialSave && (selectedCount === 0 || hasErrors))
    )
      return;

    saving.current = true;
    setIsSaving(true);
    const now = new Date();
    const progress: BudgetHandoffSave = partialSave
      ? {
          ...partialSave,
          savedCategoryKeys: new Set(partialSave.savedCategoryKeys),
        }
      : {
          budgetKey: selectedBudget?.budgetKey ?? null,
          year: selectedBudget?.year ?? now.getFullYear(),
          month: selectedBudget?.month ?? now.getMonth() + 1,
          incomes: incomesToSave,
          incomesSaved: false,
          items: resolvedRows.flatMap((row, index) => {
            const amount = rowValidations[index]?.amount;
            const categoryKey = Number(row.categoryKey);
            return row.selected &&
              typeof amount === "number" &&
              Number.isSafeInteger(categoryKey) &&
              categoryKey > 0
              ? [{ amount, categoryKey, recurrency: row.recurrency }]
              : [];
          }),
          existingKeys: selectedBudget
            ? new Set(
                selectedBudget.categories.map(
                  (category) => category.category_key,
                ),
              )
            : undefined,
          savedCategoryKeys: new Set(),
        };
    let wroteChanges = partialSave !== null;
    let finished = false;

    try {
      if (progress.budgetKey === null) {
        const created = await createBudget.mutateAsync({
          dependentsNum: 0,
          houseHoldSize: 1,
          incomes: progress.incomes,
          visibility,
        });
        progress.budgetKey = created.data.budgetKey;
        progress.incomesSaved = true;
        wroteChanges = true;
      }

      const { budgetKey, month, year } = progress;
      if (!progress.incomesSaved && progress.incomes.length > 0) {
        await addBudgetIncomes.mutateAsync({
          budgetKey,
          incomes: progress.incomes,
        });
        progress.incomesSaved = true;
        wroteChanges = true;
      }

      if (!progress.existingKeys && progress.items.length > 0) {
        const template = await getBudgetTemplateByYearAndMonth({
          budgetKey,
          month,
          year,
        });
        progress.existingKeys = new Set(
          template.budget.categories.map((category) => category.category_key),
        );
      }
      for (const item of progress.items) {
        if (progress.savedCategoryKeys.has(item.categoryKey)) continue;
        if (progress.existingKeys?.has(item.categoryKey)) {
          await editBudgetCategory.mutateAsync({
            amount: item.amount,
            applyToFollowingMonths: true,
            budgetKey,
            categoryKey: item.categoryKey,
            month,
            recurrency: item.recurrency,
            year,
          });
        } else {
          await addBudgetCategory.mutateAsync({
            amountBudgeted: item.amount,
            budgetKey,
            categoryKey: item.categoryKey,
            recurrency: item.recurrency,
          });
        }
        progress.savedCategoryKeys.add(item.categoryKey);
        wroteChanges = true;
      }

      await finish("budget", `/budgets/${budgetKey}/${year}/${month}`);
      toast.success(t("calculatorHandoff.budgetSaved"));
      finished = true;
    } catch (error) {
      if (wroteChanges) setPartialSave(progress);
      if (isSaveUnconfirmedError(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(t("server-error"));
    } finally {
      if (wroteChanges)
        void invalidateBudgets(queryClient).catch(() => undefined);
      if (!finished) {
        saving.current = false;
        setIsSaving(false);
      }
    }
  };

  if (result) return <CalculatorAccountBridge {...result} />;

  const sourceLabel = t(`calculatorHandoff.sources.${handoff.source}`);

  return (
    <PageShell>
      <PageHeader
        title={t("calculatorHandoff.budgetTitle")}
        description={t("calculatorHandoff.budgetDescription", {
          source: sourceLabel,
        })}
      />

      <div className="max-w-3xl space-y-6">
        <Card>
          <fieldset
            disabled={isSaving || partialSave !== null}
            className="divide-border min-w-0 divide-y"
          >
            <div className="space-y-3 p-6">
              {budgets.length > 0 ? (
                <div className="space-y-2">
                  <Label htmlFor="calculator-handoff-budget-target">
                    {t("calculatorHandoff.targetBudgetLabel")}
                  </Label>
                  <Select
                    value={targetBudgetValue}
                    onValueChange={setTargetBudgetValue}
                  >
                    <SelectTrigger
                      id="calculator-handoff-budget-target"
                      className="max-w-sm"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {budgets.map((budget) => (
                        <SelectItem
                          key={budget.budgetKey}
                          value={String(budget.budgetKey)}
                        >
                          {[
                            budget.name,
                            t(`budgetVisibility.${budgetVisibilityOf(budget)}`),
                            ...(budget.currencyCode === handoff.currency
                              ? []
                              : [budget.currencyCode]),
                          ].join(" · ")}
                        </SelectItem>
                      ))}
                      <SelectItem value={NEW_BUDGET_VALUE}>
                        {t("calculatorHandoff.createNewBudgetOption")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              {selectedBudget === null &&
              (hasIncomes || budgets.length === 0) ? (
                <p className="text-muted-foreground text-sm">
                  {hasIncomes
                    ? t("calculatorHandoff.incomesNewBudgetHint")
                    : t("calculatorHandoff.noExistingBudgetHint")}
                </p>
              ) : null}
              {selectedBudget === null ? (
                <div className="space-y-1">
                  <SegmentedRadioGroup<BudgetVisibility>
                    name="calculator-handoff-budget-visibility"
                    legend={t("budgetVisibility.wizard-title")}
                    value={visibility}
                    onChange={setVisibility}
                    options={BUDGET_VISIBILITIES.map((option) => ({
                      label: t(`budgetVisibility.${option}`),
                      value: option,
                    }))}
                  />
                  <p className="text-muted-foreground text-xs">
                    {t(`budgetVisibility.${visibility}-description`)}{" "}
                    {t("calculatorHandoff.visibilityFixed")}
                  </p>
                </div>
              ) : null}
              {currencyCode !== handoff.currency ? (
                <p role="status" className="text-warning-text text-sm">
                  {t("calculatorHandoff.currencyMismatch", {
                    budgetCurrency: currencyCode,
                    handoffCurrency: handoff.currency,
                  })}
                </p>
              ) : null}
              <p className="text-muted-foreground text-xs">
                {t("calculatorHandoff.reviewNote")}
              </p>
            </div>

            {incomeRows.map((row, index) => {
              const amount = monthlyIncomes[index];
              const canReplace =
                selectedBudget !== null && replaceableIncomes.length > 0;
              const replaceTaken = showValidation && replacesTaken(row);
              return (
                <div key={row.id} className="space-y-4 p-6">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <Checkbox
                      checked={row.selected}
                      onCheckedChange={(checked) =>
                        updateIncome(row.id, { selected: checked === true })
                      }
                      aria-label={t(`calculatorHandoff.incomes.${row.id}`)}
                    />
                    <span className="text-foreground text-sm font-medium">
                      {t(`calculatorHandoff.incomes.${row.id}`)}
                    </span>
                  </label>
                  <div
                    className={
                      canReplace
                        ? "grid gap-4 sm:grid-cols-3"
                        : "grid gap-4 sm:grid-cols-2"
                    }
                  >
                    {canReplace ? (
                      <div className="space-y-2">
                        <Label htmlFor={`handoff-income-target-${row.id}`}>
                          {t("calculatorHandoff.incomeTargetLabel")}
                        </Label>
                        <Select
                          disabled={!row.selected}
                          value={incomeChoiceOf(row.id)}
                          onValueChange={(value) => chooseIncome(row.id, value)}
                        >
                          <SelectTrigger
                            id={`handoff-income-target-${row.id}`}
                            aria-invalid={replaceTaken ? true : undefined}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={ADD_INCOME_VALUE}>
                              {t("calculatorHandoff.incomeAddNew")}
                            </SelectItem>
                            {replaceableIncomes.map((income) => (
                              <SelectItem
                                key={income.budgetTemplateIncomeKey}
                                value={String(income.budgetTemplateIncomeKey)}
                              >
                                {t.rich("calculatorHandoff.incomeReplace", {
                                  amount: () => (
                                    <Amount
                                      value={Number(income.amount)}
                                      currency={currencyCode}
                                    />
                                  ),
                                  name: income.name,
                                })}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {replaceTaken ? (
                          <p
                            role="alert"
                            className="text-destructive-text text-xs"
                          >
                            {t("calculatorHandoff.incomeReplaceTaken")}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="space-y-2">
                      <Label htmlFor={`handoff-income-amount-${row.id}`}>
                        {t("calculatorHandoff.amountLabel")}
                      </Label>
                      <MoneyInput
                        id={`handoff-income-amount-${row.id}`}
                        currency={currencyCode}
                        disabled={!row.selected}
                        value={budgetInput(row.amount, currencyCode)}
                        aria-invalid={
                          showValidation && row.selected && amount === null
                            ? true
                            : undefined
                        }
                        onChange={(event) =>
                          updateIncome(row.id, {
                            amount: event.target.value,
                          })
                        }
                      />
                      {showValidation && row.selected && amount === null ? (
                        <p
                          role="alert"
                          className="text-destructive-text text-xs"
                        >
                          {t("invalid-amount")}
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`handoff-income-recurrency-${row.id}`}>
                        {t("calculatorHandoff.frequencyLabel")}
                      </Label>
                      <Select
                        disabled={!row.selected}
                        value={row.recurrency}
                        onValueChange={(value) =>
                          updateIncome(row.id, {
                            recurrency: value as CalculatorHandoffRecurrency,
                          })
                        }
                      >
                        <SelectTrigger
                          id={`handoff-income-recurrency-${row.id}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {CALCULATOR_HANDOFF_RECURRENCIES.map((frequency) => (
                            <SelectItem key={frequency} value={frequency}>
                              {t(
                                frequency === "MONTHLY"
                                  ? "recurrency_monthly"
                                  : "recurrency_annually",
                              )}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              );
            })}

            {resolvedRows.map((row, index) => {
              const validation = rowValidations[index];
              const numericCategoryKey = Number(row.categoryKey);
              const existingAmount =
                selectedBudget && Number.isFinite(numericCategoryKey)
                  ? existingCategoryByKey.get(numericCategoryKey)
                  : undefined;
              const monthlyEquivalent =
                validation.amount !== null && row.recurrency === "ANNUALLY"
                  ? calculatorHandoffMonthlyEquivalent(
                      validation.amount,
                      row.recurrency,
                      currencyCode,
                    )
                  : null;

              return (
                <div key={row.id} className="space-y-4 p-6">
                  <div className="flex items-start justify-between gap-4">
                    <label className="flex min-h-11 cursor-pointer items-center gap-3">
                      <Checkbox
                        checked={row.selected}
                        onCheckedChange={(checked) =>
                          updateRow(row.id, { selected: checked === true })
                        }
                        aria-label={t(`calculatorHandoff.items.${row.id}`)}
                      />
                      <span className="text-foreground text-sm font-medium">
                        {t(`calculatorHandoff.items.${row.id}`)}
                      </span>
                    </label>
                    {monthlyEquivalent !== null ? (
                      <span className="text-muted-foreground font-mono text-xs tabular-nums">
                        {t("calculatorHandoff.monthlyEquivalent", {
                          amount: formatCurrency(
                            monthlyEquivalent,
                            currencyCode,
                          ),
                        })}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor={`handoff-category-${row.id}`}>
                        {t("calculatorHandoff.categoryLabel")}
                      </Label>
                      <Select
                        disabled={!row.selected || isLoadingCategories}
                        value={row.categoryKey || undefined}
                        onValueChange={(value) =>
                          updateRow(row.id, {
                            categoryKey: value,
                            categoryTouched: true,
                          })
                        }
                      >
                        <SelectTrigger
                          id={`handoff-category-${row.id}`}
                          aria-invalid={
                            showValidation && Boolean(validation?.categoryError)
                              ? true
                              : undefined
                          }
                        >
                          <SelectValue
                            placeholder={t(
                              "calculatorHandoff.categoryPlaceholder",
                            )}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {selectableCategories.map((category) => (
                            <SelectItem
                              key={category.categoryKey}
                              value={String(category.categoryKey)}
                            >
                              {category.isSystemCategory
                                ? getCategoryDisplayName(t, category.name)
                                : category.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {showValidation && validation?.categoryError ? (
                        <p
                          role="alert"
                          className="text-destructive-text text-xs"
                        >
                          {validation.categoryError}
                        </p>
                      ) : row.selected &&
                        selectedBudget &&
                        row.categoryKey &&
                        existingAmount !== undefined ? (
                        <p className="text-muted-foreground text-xs">
                          {existingAmount > 0
                            ? t("calculatorHandoff.updatesExistingWithAmount", {
                                amount: formatCurrency(
                                  existingAmount,
                                  currencyCode,
                                ),
                              })
                            : t("calculatorHandoff.updatesExisting")}
                        </p>
                      ) : row.selected && selectedBudget && row.categoryKey ? (
                        <p className="text-muted-foreground text-xs">
                          {t("calculatorHandoff.addsCategory")}
                        </p>
                      ) : null}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`handoff-amount-${row.id}`}>
                        {t("calculatorHandoff.amountLabel")}
                      </Label>
                      <MoneyInput
                        id={`handoff-amount-${row.id}`}
                        currency={currencyCode}
                        disabled={!row.selected}
                        value={budgetInput(row.amount, currencyCode)}
                        aria-invalid={
                          showValidation && Boolean(validation?.amountError)
                            ? true
                            : undefined
                        }
                        onChange={(event) =>
                          updateRow(row.id, {
                            amount: event.target.value,
                          })
                        }
                      />
                      {showValidation && validation?.amountError ? (
                        <p
                          role="alert"
                          className="text-destructive-text text-xs"
                        >
                          {validation.amountError}
                        </p>
                      ) : null}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`handoff-recurrency-${row.id}`}>
                        {t("calculatorHandoff.frequencyLabel")}
                      </Label>
                      <Select
                        disabled={!row.selected}
                        value={row.recurrency}
                        onValueChange={(value) =>
                          updateRow(row.id, {
                            recurrency: value as CalculatorHandoffRecurrency,
                          })
                        }
                      >
                        <SelectTrigger id={`handoff-recurrency-${row.id}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {CALCULATOR_HANDOFF_RECURRENCIES.map((frequency) => (
                            <SelectItem key={frequency} value={frequency}>
                              {t(
                                frequency === "MONTHLY"
                                  ? "recurrency_monthly"
                                  : "recurrency_annually",
                              )}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              );
            })}

            <div className="bg-muted flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-muted-foreground text-sm">
                {t("calculatorHandoff.selectedSummary", {
                  count: selectedCount,
                })}
              </span>
              <span className="text-foreground flex flex-col gap-1 font-mono text-sm font-medium tabular-nums sm:items-end">
                {resolvedRows.length > 0 || incomeRows.length === 0 ? (
                  <span>
                    {t("calculatorHandoff.monthlyTotal", {
                      amount: formatCurrency(totalMonthlyImpact, currencyCode),
                    })}
                  </span>
                ) : null}
                {incomeTotals ? (
                  <span>
                    {t("calculatorHandoff.monthlyIncomeNowAndAfter", {
                      after: formatCurrency(incomeTotals.after, currencyCode),
                      current: formatCurrency(
                        incomeTotals.current,
                        currencyCode,
                      ),
                    })}
                  </span>
                ) : incomeRows.length > 0 ? (
                  <span>
                    {t("calculatorHandoff.monthlyIncomeTotal", {
                      amount: formatCurrency(totalMonthlyIncome, currencyCode),
                    })}
                  </span>
                ) : null}
              </span>
            </div>
          </fieldset>
        </Card>

        {partialSave ? (
          <p role="status" className="text-warning-text text-sm">
            {t("calculatorHandoff.partialBudgetSave")}
          </p>
        ) : null}
        {needsBudgetCurrency && accounts.isError ? (
          <DataLoadError
            error={accounts.error}
            onRetry={() => void accounts.refetch()}
          />
        ) : null}
        {showValidation && selectedCount === 0 ? (
          <p role="alert" className="text-destructive-text text-sm">
            {t("calculatorHandoff.selectAtLeastOne")}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={handleDiscard}
            disabled={isSaving || isDiscarding}
            loading={isDiscarding}
          >
            {t("calculatorHandoff.discard")}
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={handleSave}
            disabled={
              isSaving ||
              isDiscarding ||
              cannotConfirmCurrency ||
              (!partialSave && (selectedCount === 0 || isLoadingCategories))
            }
            loading={isSaving}
          >
            {selectedBudget === null && hasIncomes
              ? t("calculatorHandoff.saveBudgetWithIncome")
              : t("calculatorHandoff.saveBudgetItems")}
          </Button>
        </div>
      </div>
    </PageShell>
  );
}
