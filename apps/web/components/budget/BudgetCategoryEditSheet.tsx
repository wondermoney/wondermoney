"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  type BudgetEditPlan,
  previewBudgetEdit,
} from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import { Amount } from "@/components/ui/Amount";
import { Colon } from "@/components/ui/Marks";
import Text from "@/components/ui/Typography/Text";
import { useRouter } from "@/i18n/navigation";
import useBudgetSuggestions from "@/lib/api/budget/useBudgetSuggestions";
import useEditBudgetCategory from "@/lib/api/budget/useEditBudgetCategory";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import { useBudgetSuggestionAmount } from "@/lib/budget/useBudgetSuggestionAmount";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import {
  getCurrencySymbol,
  SupportedCurrencyCodes,
} from "@/lib/utils/currencySymbol";
import { parseLocaleNumber, zLocaleNumber } from "@/lib/utils/number";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";
import {
  convertMonthlyAmountToAnuallizedMonthlyAmount,
  convertRecurrencyIntoMonthsInYear,
  convertRecurrencyMonthsIntoString,
  Recurrency,
} from "@/lib/utils/recurrency";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../ui/Form";
import { Input } from "../ui/input";
import { Label } from "../ui/Label";
import { MoneyInput } from "../ui/MoneyInput";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "../ui/sheet";
import { Switch } from "../ui/switch";
import { BudgetRow } from "./BudgetTable";

const recurrencyOptions = [
  { value: "MONTHLY", label: "recurrency_monthly" },
  { value: "MONTHLY_14", label: "recurrency_monthly_14" },
  { value: "QUARTERLY", label: "recurrency_quarterly" },
  { value: "ANNUALLY", label: "recurrency_annually" },
  { value: "BI_ANNUALLY", label: "recurrency_biannually" },
];

type Props = {
  budgetKey: number;
  year: number;
  month: number;
  category: BudgetRow;
  currency: SupportedCurrencyCodes;
  review?: BudgetEditPlan;
  onReviewSaved?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes when the sheet closes; the sheet has no trigger of its own. */
  onCloseAutoFocus?: (event: Event) => void;
};

const createFormSchema = (
  t: ReturnType<typeof useTranslations>,
  locale: string,
) =>
  z.object({
    budgeted: zLocaleNumber(locale, t("invalid-amount")).pipe(
      z.number().positive(t("budget-amount-positive")),
    ),
    recurrency: z.enum(Recurrency).optional(),
    rolloverEnabled: z.boolean(),
    applyToFollowingMonths: z.boolean().optional().default(true),
  });

type FormInput = z.input<ReturnType<typeof createFormSchema>>;
type FormSchema = z.output<ReturnType<typeof createFormSchema>>;

export function BudgetCategoryEditSheet({
  budgetKey,
  year,
  month,
  category,
  currency,
  review,
  onReviewSaved,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: Props) {
  const t = useTranslations();
  const locale = useLocale();
  const formSchema = createFormSchema(t, locale);
  const form = useForm<FormInput, undefined, FormSchema>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      // The API can return a monthly amount derived from an annual/quarterly
      // recurrency (e.g. 7000 / 12 = 583.3333...) — round to cents so the
      // input doesn't show more precision than every other amount field in
      // the app displays.
      budgeted: Math.round(category.budgeted * 100) / 100,
      recurrency: category.recurrency
        ? convertRecurrencyMonthsIntoString(category.recurrency)
        : Recurrency.MONTHLY,
      rolloverEnabled: category.rolloverEnabled ?? false,
      applyToFollowingMonths: !review,
    },
  });
  const {
    handleSubmit,
    reset,
    formState: { defaultValues, isSubmitting },
  } = form;

  const recurrency = useWatch({ control: form.control, name: "recurrency" });

  const rollover = useWatch({ control: form.control, name: "rolloverEnabled" });
  const editBudgetCategoryMutation = useEditBudgetCategory();
  const queryClient = useQueryClient();
  const router = useRouter();
  const suggestionAmount = useBudgetSuggestionAmount(currency);
  const { data: suggestions } = useBudgetSuggestions(
    { budgetKey, month, year },
    { enabled: open, staleTime: 60_000 },
  );
  const suggestion = suggestions?.categories.find(
    (item) => item.categoryKey === category.key,
  );
  // Follows the recurrence picked in the form: applying it fills the amount per occurrence.
  const offer =
    suggestion?.hasEnoughData && suggestion.suggested !== null
      ? suggestionAmount(
          suggestion.suggested,
          recurrency
            ? convertRecurrencyIntoMonthsInYear(recurrency)
            : undefined,
        )
      : null;

  const onSubmit: SubmitHandler<FormSchema> = async (values) => {
    if (review && new Date().getTime() >= review.expiresAt) {
      onOpenChange(false);
      return;
    }
    const amount =
      values.budgeted !== defaultValues?.budgeted ? values.budgeted : undefined;
    const recurrency =
      values.recurrency !== defaultValues?.recurrency
        ? values.recurrency
        : undefined;
    const rolloverEnabled =
      values.rolloverEnabled !== defaultValues?.rolloverEnabled
        ? values.rolloverEnabled
        : undefined;
    if (
      amount === undefined &&
      recurrency === undefined &&
      rolloverEnabled === undefined
    ) {
      onOpenChange(false);
      return;
    }

    try {
      await editBudgetCategoryMutation.mutateAsync({
        categoryKey: category.key,
        budgetKey,
        year,
        month,
        amount,
        recurrency,
        rolloverEnabled,
        applyToFollowingMonths: values.applyToFollowingMonths,
      });
      if (review) onReviewSaved?.();
      // Forward edits can affect later months and years. Refresh server-rendered
      // rows as well as cached budget views and the budget versus actual report.
      await invalidateBudgets(queryClient, { refresh: () => router.refresh() });
      reset();
      onOpenChange(false);
      toast.success(t("budget-category-updated"));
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
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className={
          review
            ? "flex w-full flex-col gap-0 px-0"
            : "flex flex-col gap-0 px-0"
        }
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader className="shrink-0 px-6">
          <SheetTitle className="wrap-anywhere">
            {t("edit-budget-category")}
            {review
              ? ` · ${category.isSystemCategory ? t(getCategoryTranslationKey(category.name)) : category.name}`
              : null}
          </SheetTitle>
          <SheetDescription>
            {t(
              review
                ? "budgetReview.helper"
                : "edit-budget-category-description",
            )}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            className="min-h-0 space-y-6 overflow-y-auto overscroll-contain px-6 pt-8"
            onSubmit={handleSubmit(onSubmit)}
            id="edit-budget-category-form"
          >
            <FormField
              control={form.control}
              name="recurrency"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("recurrence-question")}</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    defaultValue={field.value}
                  >
                    <FormControl>
                      <SelectTrigger className="w-[180px]">
                        <SelectValue placeholder={t("recurrence")} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectGroup>
                        {recurrencyOptions.map((r) => (
                          <SelectItem key={r.value} value={r.value}>
                            {t(r.label)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="budgeted"
              defaultValue={category.budgeted}
              render={({ field }) => {
                const budgetedPreviewValue =
                  typeof field.value === "number"
                    ? field.value
                    : (parseLocaleNumber(field.value, locale) ?? 0);

                const monthly = convertMonthlyAmountToAnuallizedMonthlyAmount(
                  budgetedPreviewValue,
                  recurrency
                    ? convertRecurrencyIntoMonthsInYear(recurrency)
                    : 12,
                );
                const preview =
                  review && previewBudgetEdit(review, monthly, rollover);
                return (
                  <FormItem>
                    <FormLabel>{t("amount")}</FormLabel>
                    <FormControl>
                      <MoneyInput type="tel" currency={currency} {...field} />
                    </FormControl>
                    <FormDescription>
                      {t("total-yearly-value")}
                      <Colon />{" "}
                      <Amount
                        value={
                          budgetedPreviewValue *
                          (recurrency
                            ? convertRecurrencyIntoMonthsInYear(recurrency)
                            : 12)
                        }
                        currency={currency}
                      />{" "}
                      ({t("value-x-recurrence")})
                    </FormDescription>
                    <FormDescription>
                      {t("monthly-value-annualized")}
                      <Colon /> <Amount value={monthly} currency={currency} />
                    </FormDescription>
                    {preview && review ? (
                      <div
                        role="status"
                        aria-atomic="true"
                        className="space-y-1 border-t pt-3 text-sm"
                      >
                        <p className="font-medium">
                          {t("budgetReview.preview")}
                        </p>
                        {(
                          [
                            ["spent", review.spent],
                            ["remaining", preview.remaining],
                            ["total", preview.total],
                            ["gap", preview.gap],
                          ] as const
                        ).map(([label, value]) =>
                          value === null ? null : (
                            <p
                              key={label}
                              className="flex flex-wrap justify-between gap-x-2"
                            >
                              <span>{t(`budgetReview.${label}`)}</span>
                              <Amount
                                value={value}
                                currency={currency}
                                tone={
                                  label === "remaining" ? "threshold" : "level"
                                }
                              />
                            </p>
                          ),
                        )}
                      </div>
                    ) : null}
                    <FormMessage />
                  </FormItem>
                );
              }}
            />
            {offer ? (
              <div className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <Text variant="smallText">
                  {t("budget-suggestion-label", { amount: offer.label })}
                </Text>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    form.setValue("budgeted", offer.amount, {
                      shouldValidate: true,
                    })
                  }
                >
                  {t("budget-suggestion-apply")}
                </Button>
              </div>
            ) : suggestion ? (
              <Text variant="smallText" className="text-muted-foreground">
                {t("budget-suggestion-not-enough-data")}
              </Text>
            ) : null}
            <FormField
              control={form.control}
              name="rolloverEnabled"
              render={({ field }) => (
                <FormItem className="flex flex-row items-start justify-between gap-4">
                  <div className="space-y-1">
                    <FormLabel>{t("budget-rollover-toggle")}</FormLabel>
                    <FormDescription>
                      {t("budget-rollover-toggle-help")}
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="applyToFollowingMonths"
              rules={{ required: t("invalid-file-required") }}
              render={({ field }) => (
                <FormItem>
                  <div className="align-center flex flex-row gap-3 pb-4">
                    <FormControl>
                      <Checkbox
                        id="apply-to-following-months"
                        checked={field.value}
                        onCheckedChange={(value: boolean) =>
                          form.setValue(field.name, value)
                        }
                      />
                    </FormControl>
                    <Label htmlFor="apply-to-following-months">
                      {t("apply-change-months")}
                    </Label>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
        <SheetFooter className="shrink-0 px-6">
          <Button
            type="submit"
            loading={isSubmitting}
            form="edit-budget-category-form"
          >
            {t("save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
