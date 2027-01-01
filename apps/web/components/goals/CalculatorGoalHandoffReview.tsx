"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  CalculatorAccountBridge,
  useCalculatorHandoffReview,
} from "@/components/calculator-handoff/CalculatorAccountBridge";
import { GOAL_PRIORITY_TILE_CLASS } from "@/components/goals/goal-option-tiles";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import DatePicker from "@/components/ui/DatePicker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { Textarea } from "@/components/ui/textarea";
import useAccounts from "@/lib/api/account/useAccounts";
import { isDemoReadOnlyError, isSaveUnconfirmedError } from "@/lib/api/errors";
import useCreateGoal from "@/lib/api/goals/useCreateGoal";
import {
  type CalculatorGoalHandoffPayload,
  type CalculatorHandoffGoalPresetKey,
} from "@/lib/calculator-handoff/schema";
import {
  formatGoalAmountInput,
  formatGoalDateInput,
  GOAL_PRIORITY_OPTIONS,
  type GoalPriority,
  parseGoalDateInput,
  parseGoalMoney,
} from "@/lib/goals/form";

/** `date` plus whole months, on the month's last day when it is shorter (31 January + 1 is 28 February). */
function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0,
  ).getDate();
  result.setDate(Math.min(date.getDate(), lastDay));
  return result;
}

/** What a goal's amounts rest on, for the calculators whose amounts need saying: its description. */
const GOAL_NOTES: Partial<
  Record<
    CalculatorHandoffGoalPresetKey,
    "assumedReturnNote" | "todaysMoneyNote"
  >
> = {
  financial_independence: "todaysMoneyNote",
  investment_goal: "assumedReturnNote",
};

interface CalculatorGoalHandoffReviewProps {
  readonly handoff: CalculatorGoalHandoffPayload;
}

export function CalculatorGoalHandoffReview({
  handoff,
}: CalculatorGoalHandoffReviewProps) {
  const t = useTranslations();
  const locale = useLocale();
  const { finish, result } = useCalculatorHandoffReview();
  const createGoal = useCreateGoal();
  const { data: accountsData } = useAccounts();

  // The goal is kept in the viewer's own currency, which the accounts list names; never the
  // first account's, which may be a partner's.
  const currencyCode = accountsData?.currencyCode ?? handoff.currency;

  const tomorrowIso = useMemo(() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
  }, []);

  const [name, setName] = useState(() =>
    t(`calculatorHandoff.goalPresets.${handoff.goal.presetKey}`),
  );
  // The calculator's amounts until they are edited, in the decimals of the goal's currency.
  const [typedTargetAmount, setTargetAmountText] = useState<string>();
  const [typedMonthlyContribution, setMonthlyContributionText] =
    useState<string>();
  const targetAmountText =
    typedTargetAmount ??
    formatGoalAmountInput(handoff.goal.targetAmount, currencyCode, locale);
  const monthlyContributionText =
    typedMonthlyContribution ??
    formatGoalAmountInput(
      handoff.goal.monthlyContributionTarget || undefined,
      currencyCode,
      locale,
    );
  // A period from the calculator becomes the target date, counted from today.
  const [targetDate, setTargetDate] = useState(() =>
    handoff.goal.targetMonths
      ? formatGoalDateInput(addMonths(new Date(), handoff.goal.targetMonths))
      : "",
  );
  const [priority, setPriority] = useState<GoalPriority>(0);
  const [description, setDescription] = useState(() => {
    const note = GOAL_NOTES[handoff.goal.presetKey];
    return note ? t(`calculatorHandoff.${note}`) : "";
  });
  const [showValidation, setShowValidation] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);

  const positiveAmount = (text: string) => {
    const amount = parseGoalMoney(text, locale, currencyCode);
    return amount > 0 ? amount : null;
  };
  const parsedTargetAmount = positiveAmount(targetAmountText);
  const parsedMonthlyContribution = positiveAmount(monthlyContributionText);

  const nameError = name.trim().length > 0 ? null : t("goals.name-required");
  const amountError = (text: string) =>
    text.trim() && Number.isNaN(parseGoalMoney(text, locale, currencyCode))
      ? t("invalid-amount")
      : t("goals.amount-must-be-positive");
  const targetAmountError =
    parsedTargetAmount !== null ? null : amountError(targetAmountText);
  const monthlyError =
    !monthlyContributionText.trim() || parsedMonthlyContribution !== null
      ? null
      : amountError(monthlyContributionText);
  const targetDateError =
    !targetDate || targetDate >= tomorrowIso ? null : t("invalid-date");

  const hasErrors = Boolean(
    nameError || targetAmountError || monthlyError || targetDateError,
  );

  const handleDiscard = async () => {
    setIsDiscarding(true);
    await finish("discarded", "/goals");
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setShowValidation(true);
    if (hasErrors || createGoal.isPending || parsedTargetAmount === null)
      return;

    try {
      const response = await createGoal.mutateAsync({
        description: description.trim() || undefined,
        monthlyContributionTarget: parsedMonthlyContribution ?? undefined,
        name: name.trim(),
        priority,
        targetAmount: parsedTargetAmount,
        targetDate: targetDate || undefined,
        type: "save_up",
      });
      const goalKey = response.data?.goal?.goalKey;
      await finish("goal", goalKey ? `/goals/${goalKey}` : "/goals");
      toast.success(t("goals.create-success"));
    } catch (error) {
      if (isSaveUnconfirmedError(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(t("server-error"));
    }
  };

  if (result) return <CalculatorAccountBridge {...result} />;

  const sourceLabel = t(`calculatorHandoff.sources.${handoff.source}`);

  return (
    <PageShell>
      <PageHeader
        title={t("calculatorHandoff.goalTitle")}
        description={t("calculatorHandoff.goalDescription", {
          source: sourceLabel,
        })}
      />

      <form noValidate onSubmit={handleSave} className="max-w-2xl space-y-6">
        <Card>
          <CardContent className="space-y-6 p-6">
            <p className="text-muted-foreground text-xs">
              {t("calculatorHandoff.reviewNote")}
            </p>

            <div className="space-y-2">
              <Label htmlFor="handoff-goal-name">{t("goals.name")}</Label>
              <Input
                id="handoff-goal-name"
                value={name}
                required
                aria-invalid={
                  showValidation && Boolean(nameError) ? true : undefined
                }
                onChange={(event) => setName(event.target.value)}
                placeholder={t("goals.name-placeholder")}
              />
              {showValidation && nameError ? (
                <p role="alert" className="text-destructive-text text-xs">
                  {nameError}
                </p>
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="handoff-goal-target">
                  {t("goals.target-amount")}
                </Label>
                <MoneyInput
                  id="handoff-goal-target"
                  currency={currencyCode}
                  required
                  value={targetAmountText}
                  aria-invalid={
                    showValidation && Boolean(targetAmountError)
                      ? true
                      : undefined
                  }
                  onChange={(event) => setTargetAmountText(event.target.value)}
                />
                {showValidation && targetAmountError ? (
                  <p role="alert" className="text-destructive-text text-xs">
                    {targetAmountError}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="handoff-goal-monthly">
                  {t("goals.monthly-contribution")}
                </Label>
                <MoneyInput
                  id="handoff-goal-monthly"
                  currency={currencyCode}
                  value={monthlyContributionText}
                  aria-invalid={
                    showValidation && Boolean(monthlyError) ? true : undefined
                  }
                  onChange={(event) =>
                    setMonthlyContributionText(event.target.value)
                  }
                />
                {showValidation && monthlyError ? (
                  <p role="alert" className="text-destructive-text text-xs">
                    {monthlyError}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label>{t("goals.target-date")}</Label>
              <DatePicker
                value={parseGoalDateInput(targetDate)}
                onSelect={(date) => setTargetDate(formatGoalDateInput(date))}
                disabled={{ before: parseGoalDateInput(tomorrowIso) as Date }}
                placeholder={t("goals.target-date-placeholder")}
              />
              {showValidation && targetDateError ? (
                <p role="alert" className="text-destructive-text text-xs">
                  {targetDateError}
                </p>
              ) : null}
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                {t("goals.priority-label")}
              </legend>
              <div
                className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                role="radiogroup"
                aria-label={t("goals.priority-label")}
              >
                {GOAL_PRIORITY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={priority === option.value}
                    onClick={() => setPriority(option.value)}
                    className={GOAL_PRIORITY_TILE_CLASS}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="space-y-2">
              <Label htmlFor="handoff-goal-description">
                {t("goals.description")}
              </Label>
              <Textarea
                id="handoff-goal-description"
                value={description}
                maxLength={500}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t("goals.description-placeholder")}
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={handleDiscard}
            disabled={createGoal.isPending || isDiscarding}
            loading={isDiscarding}
          >
            {t("calculatorHandoff.discard")}
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={createGoal.isPending || isDiscarding}
            loading={createGoal.isPending}
          >
            {t("calculatorHandoff.saveGoal")}
          </Button>
        </div>
      </form>
    </PageShell>
  );
}
