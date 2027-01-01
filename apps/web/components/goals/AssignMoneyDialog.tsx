"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  amountToUse,
  roundDownToCurrency,
} from "@wondermoney/shared/budget-recurrence";
import type { Contribution } from "@wondermoney/shared/goal-contribution";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Amount } from "@/components/ui/Amount";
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
import { Colon } from "@/components/ui/Marks";
import { isDemoReadOnlyError, isSaveUnconfirmedError } from "@/lib/api/errors";
import useAssignGoalMoney from "@/lib/api/goals/useAssignGoalMoney";
import useAvailableToAssign from "@/lib/api/goals/useAvailableToAssign";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";
import { formatLocaleNumberInput, zLocaleNumber } from "@/lib/utils/number";

import { Input } from "../ui/input";
import { GoalNoteField, useGoalNoteSchema } from "./GoalNoteField";
import { HeldInBudget } from "./HeldInBudget";

type FormValues = { amount: string | number; note: string };
type Submitted = { amount: number; note: string };

export default function AssignMoneyDialog({
  goalKey,
  isOpen,
  onOpenChange,
  currencyCode,
  review,
}: {
  goalKey: number;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  currencyCode?: string;
  review?: {
    offer: Contribution;
    recheck: (before: Contribution) => Promise<boolean>;
    onAssigned: () => void;
  };
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const mutation = useAssignGoalMoney(goalKey);
  // A suggestion is always for a goal in the main currency, and was made from that figure.
  const availableQuery = useAvailableToAssign({
    currency: review ? undefined : currencyCode,
    enabled: isOpen && !review,
  });
  const submitting = useRef(false);
  const active = useRef(false);
  const initialAmount = formatLocaleNumberInput(review?.offer.amount, locale);
  const availableToAssign = roundDownToCurrency(
    availableQuery.data?.availableToAssign ?? 0,
    currencyCode ?? "",
  );
  const maxAmount = review?.offer.amount ?? availableToAssign;
  // Typed in the user's locale ("1.234,56" for pt and es); unreadable input is
  // an error, never another number.
  const amountSchema = zLocaleNumber(locale, t("invalid-amount")).pipe(
    z
      .number()
      .gt(0, { message: t("goals.amount-must-be-positive") })
      .max(maxAmount, {
        message: review
          ? t("goals.contribution.limit", {
              amount: formatGoalCurrency(
                review.offer.amount,
                currencyCode,
                locale,
              ),
            })
          : t("goals.assign-money-insufficient", {
              amount: formatGoalCurrency(
                availableToAssign,
                currencyCode,
                locale,
              ),
            }),
      })
      .refine(
        (amount) => amountToUse(amount, maxAmount, currencyCode ?? "") !== null,
        t("invalid-amount"),
      ),
  );
  const noteSchema = useGoalNoteSchema();
  const form = useForm<FormValues, undefined, Submitted>({
    resolver: zodResolver(z.object({ amount: amountSchema, note: noteSchema })),
    defaultValues: { amount: "", note: "" },
  });

  useEffect(() => {
    active.current = isOpen;
    if (isOpen) form.reset({ amount: initialAmount, note: "" });
    return () => {
      active.current = false;
    };
  }, [form, initialAmount, isOpen]);

  const onSubmit = async (values: Submitted) => {
    if (!availableQuery.data || submitting.current) return;
    submitting.current = true;
    try {
      if (review && !(await review.recheck(review.offer))) {
        toast.error(t("goals.contribution.stale"));
        onOpenChange(false);
        return;
      }
      if (!active.current) return;
      await mutation.mutateAsync(
        {
          amount: values.amount,
          currency: currencyCode,
          note: values.note || undefined,
        },
        {
          onSuccess: () => {
            review?.onAssigned();
            toast.success(t("goals.assign-money-success"));
            onOpenChange(false);
          },
        },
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

      toast.error(t("server-error"));
    } finally {
      submitting.current = false;
    }
  };

  const submit = (
    <Button
      type="submit"
      form="assign-goal-money-form"
      loading={form.formState.isSubmitting || mutation.isPending}
      disabled={
        form.formState.isSubmitting ||
        mutation.isPending ||
        !availableQuery.data
      }
    >
      {t(review ? "goals.assign-money" : "submit")}
    </Button>
  );

  return (
    <DrawerDialog
      open={isOpen}
      mobileForm={review ? "single-action" : undefined}
      footer={review ? submit : undefined}
      description={review ? t("goals.contribution.reserve") : undefined}
      dismissible={!review || !form.formState.isSubmitting}
      onOpenChange={onOpenChange}
      title={t("goals.assign-money-title")}
    >
      <Form {...form}>
        <form
          id="assign-goal-money-form"
          className="w-full space-y-4"
          onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
        >
          {review && (
            <p className="text-sm font-medium wrap-anywhere">
              {review.offer.name}
            </p>
          )}
          <FormField
            control={form.control}
            name="amount"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("goals.amount")}</FormLabel>
                <FormControl>
                  <Input {...field} className="font-mono" inputMode="decimal" />
                </FormControl>
                {availableQuery.isError && !availableQuery.data ? (
                  <DataLoadError
                    error={availableQuery.error}
                    onRetry={() => void availableQuery.refetch()}
                  />
                ) : (
                  <p className="text-muted-foreground text-sm">
                    {t("goals.available-to-assign")}
                    <Colon />{" "}
                    {availableQuery.data ? (
                      <Amount
                        value={availableToAssign}
                        currency={currencyCode ?? null}
                      />
                    ) : (
                      "—"
                    )}
                  </p>
                )}
                <HeldInBudget
                  held={availableQuery.data?.heldInBudget}
                  available={availableToAssign}
                  currency={currencyCode}
                />
                {availableQuery.data?.exchangeRateMissing && currencyCode && (
                  <p className="text-muted-foreground text-sm">
                    {t("goals.assign-money-no-rate", {
                      currency: currencyCode,
                    })}
                  </p>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
          <GoalNoteField />
          {!review && <div className="flex justify-end">{submit}</div>}
        </form>
      </Form>
    </DrawerDialog>
  );
}
