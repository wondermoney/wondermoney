"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  type BudgetEditPlan,
  previewBudgetEdit,
  signedAdjustment,
} from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import { Amount } from "@/components/ui/Amount";
import { Colon } from "@/components/ui/Marks";
import Text from "@/components/ui/Typography/Text";
import { useRouter } from "@/i18n/navigation";
import useBudgetSuggestions from "@/lib/api/budget/useBudgetSuggestions";
import useEditBudgetCategory from "@/lib/api/budget/useEditBudgetCategory";
import {
  API_ERROR_CODE,
  getApiErrorCode,
  isDemoReadOnlyError,
} from "@/lib/api/errors";
import { useBudgetSuggestionAmount } from "@/lib/budget/useBudgetSuggestionAmount";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import {
  parseLocaleNumber,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "@/lib/utils/number";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";
import {
  convertMonthlyAmountToAnuallizedMonthlyAmount,
  convertRecurrencyIntoMonthsInYear,
  convertRecurrencyMonthsIntoString,
  Recurrency,
} from "@/lib/utils/recurrency";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button, buttonVariants } from "../ui/button";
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
import { SegmentedRadioGroup } from "../ui/radio";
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
  currency: string;
  review?: BudgetEditPlan;
  onReviewSaved?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes when the sheet closes; the sheet has no trigger of its own. */
  onCloseAutoFocus?: (event: Event) => void;
};

/** What the API says about an adjustment it refuses, shown under the field. */
const ADJUSTMENT_ERRORS: Partial<Record<string, string>> = {
  [API_ERROR_CODE.BUDGET_ADJUSTMENT_OVER_LEFT]: "budgetAdjustment.over-left",
  [API_ERROR_CODE.BUDGET_ADJUSTMENT_LEFT_UNKNOWN]:
    "budgetAdjustment.left-unknown",
};

const createFormSchema = (
  t: ReturnType<typeof useTranslations>,
  locale: string,
  currency: string,
) =>
  z.object({
    budgeted: zLocaleNumber(locale, t("invalid-amount")).pipe(
      z.number().positive(t("budget-amount-positive")),
    ),
    recurrency: z.enum(Recurrency).optional(),
    rolloverEnabled: z.boolean(),
    /** Always positive or blank: `takeOut` gives it its sign. Read only with rollover on. */
    adjustment: zOptionalLocaleNumber(
      locale,
      t("budgetAdjustment.invalid"),
    ).refine(
      (value) =>
        value === undefined || signedAdjustment(value, false, currency) !== null,
      t("budgetAdjustment.invalid"),
    ),
    takeOut: z.boolean(),
    /** Blank until the person picks a scope; until then it follows what the sheet is for. */
    applyToFollowingMonths: z.boolean().optional(),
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
  const formSchema = createFormSchema(t, locale, currency);
  const currentAdjustment = category.adjustment ?? 0;
  const form = useForm<FormInput, undefined, FormSchema>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      // Edit the stored amount per occurrence. Only the previews use monthly and yearly equivalents.
      budgeted: category.budgeted,
      recurrency: category.recurrency
        ? convertRecurrencyMonthsIntoString(category.recurrency)
        : Recurrency.MONTHLY,
      rolloverEnabled: category.rolloverEnabled ?? false,
      adjustment: currentAdjustment === 0 ? "" : Math.abs(currentAdjustment),
      takeOut: currentAdjustment < 0,
    },
  });
  const {
    handleSubmit,
    reset,
    formState: { defaultValues, isSubmitting },
  } = form;

  const recurrency = useWatch({ control: form.control, name: "recurrency" });

  const rollover = useWatch({ control: form.control, name: "rolloverEnabled" });
  // Turning rollover on starts the category from what it already has; after that the same amount
  // is a correction to one month.
  const starting = !defaultValues?.rolloverEnabled;
  const typedAdjustment = useWatch({ control: form.control, name: "adjustment" });
  const takeOut = useWatch({ control: form.control, name: "takeOut" });
  const draftAdjustment =
    signedAdjustment(
      typeof typedAdjustment === "number"
        ? typedAdjustment
        : (parseLocaleNumber(typedAdjustment ?? "", locale) ?? 0),
      takeOut,
      currency,
    ) ?? 0;
  // The category is read again while the sheet is open, so a change is judged on what it opened with.
  const openedAdjustment = signedAdjustment(
    Number(defaultValues?.adjustment ?? 0),
    defaultValues?.takeOut ?? false,
    currency,
  );
  // A starting balance reaches next month only if next month rolls over too, so turning rollover on
  // covers the following months until the person picks a scope.
  const pickedScope = useWatch({
    control: form.control,
    name: "applyToFollowingMonths",
  });
  const applyToFollowingMonths =
    pickedScope ?? (!review || (starting && rollover));
  /** A save that would remove adjustments, waiting for the person to agree. */
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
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

  const save = async (values: FormSchema, removeAdjustments?: true) => {
    if (review && new Date().getTime() >= review.expiresAt) {
      onOpenChange(false);
      return;
    }
    const amountChanged = values.budgeted !== defaultValues?.budgeted;
    const recurrencyChanged = values.recurrency !== defaultValues?.recurrency;
    // A following month may have another recurrence, and an amount alone would then be another
    // monthly plan. One month takes only what changed.
    const sendsPlan =
      applyToFollowingMonths && (amountChanged || recurrencyChanged);
    const amount = sendsPlan || amountChanged ? values.budgeted : undefined;
    const recurrency =
      sendsPlan || recurrencyChanged ? values.recurrency : undefined;
    const rolloverEnabled =
      values.rolloverEnabled !== defaultValues?.rolloverEnabled
        ? values.rolloverEnabled
        : undefined;
    const nextAdjustment = values.rolloverEnabled
      ? signedAdjustment(values.adjustment ?? 0, values.takeOut, currency)
      : openedAdjustment;
    const adjustment =
      nextAdjustment !== openedAdjustment ? nextAdjustment || null : undefined;
    if (
      amount === undefined &&
      recurrency === undefined &&
      rolloverEnabled === undefined &&
      adjustment === undefined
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
        adjustment,
        removeAdjustments,
        applyToFollowingMonths,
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
      const code = getApiErrorCode(error);
      if (code === API_ERROR_CODE.BUDGET_ADJUSTMENT_REMOVAL_UNCONFIRMED) {
        setConfirmingRemoval(true);
        return;
      }
      const refused = code && ADJUSTMENT_ERRORS[code];
      if (refused) {
        form.setError("adjustment", { message: t(refused) });
        return;
      }

      toast.error(t("server-error"));
    }
  };
  const onSubmit: SubmitHandler<FormSchema> = (values) => save(values);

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
                  review &&
                  previewBudgetEdit(
                    review,
                    monthly,
                    rollover,
                    // Left alone, the month keeps the one it has now.
                    draftAdjustment === openedAdjustment
                      ? undefined
                      : draftAdjustment,
                  );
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
              <p className="text-muted-foreground text-sm">
                {t("budget-suggestion-not-enough-data")}
              </p>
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
                      onCheckedChange={(checked) => {
                        field.onChange(checked);
                        if (checked) return;
                        // Its field goes with it: a half-typed amount must not hold the save back.
                        form.resetField("adjustment");
                        form.resetField("takeOut");
                      }}
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            {rollover ? (
              <div className="space-y-3">
                <FormField
                  control={form.control}
                  name="adjustment"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t(
                          starting
                            ? "budgetAdjustment.starting"
                            : "budgetAdjustment.label",
                        )}
                      </FormLabel>
                      <FormControl>
                        <MoneyInput type="tel" currency={currency} {...field} />
                      </FormControl>
                      <FormDescription>
                        {t(
                          starting
                            ? "budgetAdjustment.starting-help"
                            : "budgetAdjustment.help",
                        )}
                      </FormDescription>
                      {starting &&
                      !applyToFollowingMonths &&
                      draftAdjustment > 0 ? (
                        <p role="status" className="text-sm">
                          {t("budgetAdjustment.starting-this-month")}
                        </p>
                      ) : null}
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {starting ? null : (
                  <SegmentedRadioGroup
                    name="budget-adjustment-direction"
                    legend={t("budgetAdjustment.direction")}
                    value={takeOut ? "out" : "in"}
                    options={[
                      { value: "in", label: t("budgetAdjustment.add") },
                      { value: "out", label: t("budgetAdjustment.take-out") },
                    ]}
                    onChange={(value) => {
                      form.clearErrors("adjustment");
                      form.setValue("takeOut", value === "out");
                    }}
                  />
                )}
              </div>
            ) : null}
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
                        checked={applyToFollowingMonths}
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
        <AlertDialog
          open={confirmingRemoval}
          onOpenChange={setConfirmingRemoval}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("budgetAdjustment.remove-title")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t("budgetAdjustment.remove-body")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                className={buttonVariants({ variant: "destructive" })}
                onClick={() =>
                  void handleSubmit((values) => save(values, true))()
                }
              >
                {t("budgetAdjustment.remove-confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
