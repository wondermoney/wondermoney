"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { roundDownToCurrency } from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Input } from "@/components/ui/input";
import { Link } from "@/components/ui/Link";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import {
  API_ERROR_CODE,
  getApiAmountLimit,
  getApiErrorCode,
  isDemoReadOnlyError,
  isSaveUnconfirmedError,
} from "@/lib/api/errors";
import type { Goal } from "@/lib/api/goals/types";
import useFundGoalTransaction from "@/lib/api/goals/useFundGoalTransaction";
import useGoalLeftToPay from "@/lib/api/goals/useGoalLeftToPay";
import useGoals from "@/lib/api/goals/useGoals";
import {
  type FundableAmount,
  stillFundable,
} from "@/lib/goals/fundable-amounts";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";
import { parseLocaleNumber } from "@/lib/utils/number";

type FormValues = {
  goalKey: string;
  amount: string;
};

/** The amount a goal can pay toward, in its own currency; undefined when the transaction has none in it. */
function payableBy(
  goal: Goal,
  amounts: FundableAmount[],
): FundableAmount | undefined {
  const currency =
    goal.currencyCode ??
    (typeof goal.currencyKey === "object" ? goal.currencyKey.code : undefined);
  return amounts.find(
    ({ currencyCode }) =>
      !currency || !currencyCode || currency === currencyCode,
  );
}

export default function FundTransactionFromGoalDialog({
  amounts: wholeAmounts,
  isOpen,
  onOpenChange,
  transactionKey,
}: {
  /** What the transaction can be paid with, by currency: a goal pays in its own. */
  amounts: FundableAmount[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  transactionKey: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const goalsQuery = useGoals(undefined, { enabled: isOpen });
  const { data, error, isError, refetch } = goalsQuery;
  const left = useGoalLeftToPay(transactionKey, { enabled: isOpen });
  // Only the first time: reading it again must not take the form away.
  const isPending =
    goalsQuery.isPending || (left.isFetching && !left.isFetched);
  const amounts = useMemo(
    () => stillFundable(wholeAmounts, left.data?.amounts),
    [left.data, wholeAmounts],
  );
  const isPaid =
    amounts.length > 0 && amounts.every(({ maxAmount }) => maxAmount <= 0);
  const openGoals = useMemo(
    () =>
      (data?.goals ?? []).filter(
        (goal) => goal.status === "active" || goal.status === "paused",
      ),
    [data?.goals],
  );
  const goals = useMemo(
    () => openGoals.filter((goal) => payableBy(goal, amounts)),
    [amounts, openGoals],
  );
  const defaultGoalKey = useMemo(
    () =>
      goals.find((goal) => goal.status === "active")?.goalKey ??
      goals[0]?.goalKey,
    [goals],
  );
  const findGoal = (key: string) =>
    goals.find((goal) => String(goal.goalKey) === key);
  const payableOf = (goalKey: string) => {
    const goal = findGoal(goalKey);
    return (goal && payableBy(goal, amounts)) ?? amounts[0];
  };
  const fundingLimit = (goalKey: string) => {
    const payable = payableOf(goalKey)?.maxAmount ?? 0;
    return Math.max(
      0,
      Math.min(payable, findGoal(goalKey)?.summary?.availableAmount ?? payable),
    );
  };
  const formatLimit = (value: number, currencyCode: string | undefined) =>
    formatGoalCurrency(
      roundDownToCurrency(value, currencyCode ?? ""),
      currencyCode,
      locale,
    );
  const form = useForm<FormValues>({
    resolver: zodResolver(
      z
        .object({ goalKey: z.string(), amount: z.string() })
        .superRefine((values, ctx) => {
          if (!findGoal(values.goalKey)) {
            ctx.addIssue({
              code: "custom",
              path: ["goalKey"],
              message: t("goals.fund-transaction-goal-required"),
            });
          }
          const amount = parseLocaleNumber(values.amount, locale);
          const limit = fundingLimit(values.goalKey);
          const currencyCode = payableOf(values.goalKey)?.currencyCode;
          if (amount === null || amount <= 0) {
            ctx.addIssue({
              code: "custom",
              path: ["amount"],
              message: t("goals.fund-transaction-amount-positive"),
            });
          } else if (amount > limit) {
            ctx.addIssue({
              code: "custom",
              path: ["amount"],
              message: t("goals.fund-transaction-amount-max", {
                amount: formatLimit(limit, currencyCode),
              }),
            });
          } else if (
            amount !== roundDownToCurrency(amount, currencyCode ?? "")
          ) {
            ctx.addIssue({
              code: "custom",
              path: ["amount"],
              message: t("invalid-amount"),
            });
          }
        }),
    ),
    defaultValues: {
      goalKey: "",
      amount: "",
    },
  });

  const watchedGoalKey = useWatch({ control: form.control, name: "goalKey" });
  const selectedGoalKey = findGoal(watchedGoalKey)?.goalKey;
  const mutation = useFundGoalTransaction(selectedGoalKey ?? 0);
  const limit = fundingLimit(watchedGoalKey);
  const currencyCode = payableOf(watchedGoalKey)?.currencyCode;
  const formattedMax = formatLimit(limit, currencyCode);
  const isLeftOut = goals.length < openGoals.length;
  const currencies = new Intl.ListFormat(locale, { type: "disjunction" }).format(
    amounts.flatMap((amount) => amount.currencyCode ?? []),
  );

  useEffect(() => {
    if (!isOpen) form.reset();
  }, [form, isOpen]);

  useEffect(() => {
    if (
      isOpen &&
      defaultGoalKey &&
      !goals.some((goal) => String(goal.goalKey) === form.getValues("goalKey"))
    ) {
      form.setValue("goalKey", String(defaultGoalKey));
    }
  }, [defaultGoalKey, form, goals, isOpen]);

  const onSubmit = async (values: FormValues) => {
    if (isError || !selectedGoalKey) return;
    try {
      await mutation.mutateAsync(
        {
          amount: parseLocaleNumber(values.amount, locale) ?? Number.NaN,
          transactionKey,
        },
        { onSuccess: () => onOpenChange(false) },
      );
    } catch (error) {
      if (isSaveUnconfirmedError(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      const code = getApiErrorCode(error);
      if (code === API_ERROR_CODE.GOAL_CURRENCY_NOT_PAYABLE) {
        form.setError("goalKey", {
          message: t("goals.fund-transaction-wrong-currency", {
            currency: currencyCode ?? "",
          }),
        });
        return;
      }
      const most = getApiAmountLimit(error);
      if (code === API_ERROR_CODE.GOAL_FUNDING_EXCEEDS_TRANSACTION && most) {
        // Something else was paid since the form opened.
        void left.refetch();
        form.setError("amount", {
          message:
            most.amount > 0
              ? t("goals.fund-transaction-exceeds", {
                  amount: formatLimit(most.amount, most.currency),
                })
              : t("goals.fund-transaction-nothing-left"),
        });
        return;
      }

      toast.error(t("server-error"));
    }
  };

  return (
    <DrawerDialog
      open={isOpen}
      onOpenChange={onOpenChange}
      title={t("goals.fund-transaction-title")}
    >
      <Form {...form}>
        <form
          className="w-full space-y-4"
          id="fund-goal-transaction-form"
          onSubmit={form.handleSubmit(onSubmit)}
        >
          {isPending ? (
            <Spinner />
          ) : isPaid ? (
            <p className="text-muted-foreground text-sm">
              {left.data?.isComplete
                ? t("goals.fund-transaction-paid")
                : t("goals.fund-transaction-nothing-left")}
            </p>
          ) : (
            <>
              {isError ? (
                <DataLoadError
                  description={t("server-error")}
                  error={error}
                  onRetry={() => void refetch()}
                />
              ) : openGoals.length === 0 ? (
                <div className="bg-muted/30 text-muted-foreground rounded-md border p-4 text-sm">
                  <p>{t("goals.fund-transaction-no-goals")}</p>
                  <Link
                    href="/goals"
                    className="text-foreground mt-2 inline-flex font-medium underline-offset-4 hover:underline"
                  >
                    {t("goals.create")}
                  </Link>
                </div>
              ) : null}
              <FormField
                control={form.control}
                name="goalKey"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>{t("goals.goal")}</FormLabel>
                    <Select
                      disabled={isError || goals.length === 0}
                      onValueChange={field.onChange}
                      value={selectedGoalKey ? field.value : ""}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t("goals.goal-placeholder")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {goals.map((goal) => (
                          <SelectItem
                            key={goal.goalKey}
                            value={String(goal.goalKey)}
                          >
                            {goal.name}
                            {amounts.length > 1 && goal.currencyCode
                              ? ` · ${goal.currencyCode}`
                              : null}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {isLeftOut ? (
                      <p className="text-muted-foreground text-xs">
                        {t("goals.fund-transaction-currencies", { currencies })}
                      </p>
                    ) : null}
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>
                      {t("amount")}
                      {amounts.length > 1 && currencyCode
                        ? ` (${currencyCode})`
                        : null}
                    </FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        className="font-mono tabular-nums"
                        inputMode="decimal"
                      />
                    </FormControl>
                    <p className="text-muted-foreground text-xs">
                      {t("goals.fund-transaction-max", { amount: formattedMax })}
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex justify-end">
                <Button
                  type="submit"
                  loading={form.formState.isSubmitting || mutation.isPending}
                  disabled={
                    form.formState.isSubmitting ||
                    mutation.isPending ||
                    isError ||
                    roundDownToCurrency(limit, currencyCode ?? "") <= 0 ||
                    !selectedGoalKey
                  }
                >
                  {t("goals.fund-transaction-submit")}
                </Button>
              </div>
            </>
          )}
        </form>
      </Form>
    </DrawerDialog>
  );
}
