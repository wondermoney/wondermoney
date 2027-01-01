"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  amountToUse,
  isBelowSmallestAmount,
  roundDownToCurrency,
  smallestAmount,
} from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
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
import useMoveGoalMoneyOut from "@/lib/api/goals/useMoveGoalMoneyOut";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";
import { zLocaleNumber } from "@/lib/utils/number";

import { Input } from "../ui/input";
import { GoalNoteField, useGoalNoteSchema } from "./GoalNoteField";

type FormValues = { amount: string | number; note: string };
type Submitted = { amount: number; note: string };

export default function MoveGoalMoneyDialog({
  goalKey,
  isOpen,
  onOpenChange,
  availableAmount,
  currencyCode,
}: {
  goalKey: number;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  availableAmount: number;
  currencyCode?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const mutation = useMoveGoalMoneyOut(goalKey);
  // Typed in the user's locale ("1.234,56" for pt and es); unreadable input is
  // an error, never another number.
  const amountSchema = zLocaleNumber(locale, t("invalid-amount")).pipe(
    z
      .number()
      .gt(0, { message: t("goals.amount-must-be-positive") })
      .max(availableAmount, {
        message: t("goals.move-money-insufficient", {
          amount: formatGoalCurrency(
            roundDownToCurrency(availableAmount, currencyCode ?? ""),
            currencyCode,
            locale,
          ),
        }),
      })
      .transform((typed, ctx) => {
        const amount = amountToUse(typed, availableAmount, currencyCode ?? "");
        if (amount !== null) return amount;
        ctx.addIssue({ code: "custom", message: t("invalid-amount") });
        return z.NEVER;
      }),
  );
  const noteSchema = useGoalNoteSchema();
  const form = useForm<FormValues, undefined, Submitted>({
    resolver: zodResolver(z.object({ amount: amountSchema, note: noteSchema })),
    defaultValues: { amount: "", note: "" },
  });

  useEffect(() => {
    if (isOpen) form.reset({ amount: "", note: "" });
  }, [form, isOpen]);

  const moveOut = async (values: { amount: number; note?: string }) => {
    try {
      await mutation.mutateAsync(
        {
          amount: values.amount,
          currency: currencyCode,
          note: values.note || undefined,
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

      toast.error(t("goals.move-money-error"));
    }
  };

  // What a conversion leaves can be too little to show or type, yet a goal is archived only when empty.
  const isOnlyRest = isBelowSmallestAmount(availableAmount, currencyCode ?? "");

  return (
    <DrawerDialog
      open={isOpen}
      onOpenChange={onOpenChange}
      title={t("goals.move-money-out-title")}
    >
      {isOnlyRest ? (
        <div className="w-full space-y-4">
          <p className="text-foreground text-sm">
            {t("goals.move-money-rest", {
              amount: formatGoalCurrency(
                smallestAmount(currencyCode ?? ""),
                currencyCode,
                locale,
              ),
            })}
          </p>
          <div className="flex justify-end">
            <Button
              type="button"
              loading={mutation.isPending}
              disabled={mutation.isPending}
              onClick={() => void moveOut({ amount: availableAmount })}
            >
              {t("goals.move-money-rest-submit")}
            </Button>
          </div>
        </div>
      ) : (
        <Form {...form}>
          <form
            id="move-goal-money-form"
            className="w-full space-y-4"
            onSubmit={form.handleSubmit(moveOut)}
          >
            <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("goals.amount")}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      className="font-mono tabular-nums"
                      inputMode="decimal"
                    />
                  </FormControl>
                  <p className="text-muted-foreground text-sm">
                    {t("goals.available")}
                    <Colon />{" "}
                    <Amount
                      value={roundDownToCurrency(
                        availableAmount,
                        currencyCode ?? "",
                      )}
                      currency={currencyCode ?? null}
                    />
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
            <GoalNoteField />
            <div className="flex justify-end">
              <Button
                type="submit"
                loading={form.formState.isSubmitting || mutation.isPending}
                disabled={form.formState.isSubmitting || mutation.isPending}
              >
                {t("submit")}
              </Button>
            </div>
          </form>
        </Form>
      )}
    </DrawerDialog>
  );
}
