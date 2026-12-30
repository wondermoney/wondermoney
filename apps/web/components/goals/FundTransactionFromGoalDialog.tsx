"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  amountToUse,
  roundDownToCurrency,
} from "@wondermoney/shared/budget-recurrence";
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
import { isDemoReadOnlyError } from "@/lib/api/errors";
import useFundGoalTransaction from "@/lib/api/goals/useFundGoalTransaction";
import useGoals from "@/lib/api/goals/useGoals";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";
import { parseLocaleNumber } from "@/lib/utils/number";

type FormValues = {
  goalKey: string;
  amount: string;
};

export default function FundTransactionFromGoalDialog({
  currencyCode,
  isOpen,
  maxAmount,
  onOpenChange,
  transactionKey,
}: {
  currencyCode?: string;
  isOpen: boolean;
  maxAmount: number;
  onOpenChange: (open: boolean) => void;
  transactionKey: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const { data, error, isError, isPending, refetch } = useGoals(undefined, {
    enabled: isOpen,
  });
  const goals = useMemo(
    () =>
      (data?.goals ?? []).filter((goal) => {
        const goalCurrency =
          goal.currencyCode ??
          (typeof goal.currencyKey === "object"
            ? goal.currencyKey?.code
            : undefined);
        return (
          (goal.status === "active" || goal.status === "paused") &&
          (!goalCurrency || !currencyCode || goalCurrency === currencyCode)
        );
      }),
    [currencyCode, data?.goals],
  );
  const defaultGoalKey = useMemo(
    () =>
      goals.find((goal) => goal.status === "active")?.goalKey ??
      goals[0]?.goalKey,
    [goals],
  );
  const findGoal = (key: string) =>
    goals.find((goal) => String(goal.goalKey) === key);
  const fundingLimit = (goalKey: string) =>
    Math.max(
      0,
      Math.min(
        maxAmount,
        findGoal(goalKey)?.summary?.availableAmount ?? maxAmount,
      ),
    );
  const formatLimit = (value: number) =>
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
                amount: formatLimit(limit),
              }),
            });
          } else if (amountToUse(amount, limit, currencyCode ?? "") === null) {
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
  const formattedMax = formatLimit(limit);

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
    const amount = amountToUse(
      parseLocaleNumber(values.amount, locale) ?? Number.NaN,
      fundingLimit(values.goalKey),
      currencyCode ?? "",
    );
    if (amount === null) return;
    try {
      await mutation.mutateAsync(
        {
          amount,
          transactionKey,
        },
        { onSuccess: () => onOpenChange(false) },
      );
    } catch (error) {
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
          ) : isError ? (
            <DataLoadError
              description={t("server-error")}
              error={error}
              onRetry={() => void refetch()}
            />
          ) : goals.length === 0 ? (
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
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="amount"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("amount")}</FormLabel>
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
                limit <= 0 ||
                !selectedGoalKey
              }
            >
              {t("goals.fund-transaction-submit")}
            </Button>
          </div>
        </form>
      </Form>
    </DrawerDialog>
  );
}
