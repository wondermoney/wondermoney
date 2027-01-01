"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import { CategoryComboBoxForm } from "@/components/CategoryComboBoxForm";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Colon } from "@/components/ui/Marks";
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
import { Spinner } from "@/components/ui/Spinner";
import { useRouter } from "@/i18n/navigation";
import useAddBudgetCategory from "@/lib/api/budget/useAddBudgetCategory";
import useBudgetTemplateByYearAndMonth, {
  type BudgetCategory,
} from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import useCategories from "@/lib/api/category/useCategories";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import type { BudgetMonth } from "@/lib/budget/period";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";
import { parseLocaleNumber, zLocaleNumber } from "@/lib/utils/number";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";
import {
  convertRecurrencyIntoMonthsInYear,
  Recurrency,
} from "@/lib/utils/recurrency";

const RECURRENCIES = [
  { value: Recurrency.MONTHLY, label: "recurrency_monthly" },
  { value: Recurrency.MONTHLY_14, label: "recurrency_monthly_14" },
  { value: Recurrency.QUARTERLY, label: "recurrency_quarterly" },
  { value: Recurrency.ANNUALLY, label: "recurrency_annually" },
  { value: Recurrency.BI_ANNUALLY, label: "recurrency_biannually" },
] as const;

/** The most the API plans for one category. */
const AMOUNT_MAX = 999_999_999;

const createFormSchema = (
  t: ReturnType<typeof useTranslations>,
  locale: string,
) =>
  z.object({
    categoryKey: z.string().min(1, t("select-category")),
    amount: zLocaleNumber(locale, t("invalid-amount")).pipe(
      z
        .number()
        .positive(t("budget-amount-positive"))
        .max(AMOUNT_MAX, t("invalid-amount")),
    ),
    recurrency: z.enum(Recurrency),
  });

interface BudgetAddCategorySheetProps {
  budgetKey: number;
  /** The budget month today is in: the API adds the category from it on. */
  currentMonth: BudgetMonth;
  /** That month's categories when the page shows it; otherwise they are read. */
  currentCategories?: BudgetCategory[];
  currency: SupportedCurrencyCodes;
  onClose: () => void;
}

/**
 * Plans one more subcategory in an existing budget. It adds only that category's own rows, so the
 * plan of the others stays as it is. Mount it per use; `onClose` unmounts it.
 */
export function BudgetAddCategorySheet({
  budgetKey,
  currentMonth,
  currentCategories,
  currency,
  onClose,
}: BudgetAddCategorySheetProps) {
  const t = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const router = useRouter();
  const notifyIfRateLimited = useRateLimitToast();
  const addCategory = useAddBudgetCategory();
  const categoriesQuery = useCategories();
  const monthQuery = useBudgetTemplateByYearAndMonth(
    { budgetKey, ...currentMonth },
    { enabled: !currentCategories },
  );
  const planned = currentCategories ?? monthQuery.data?.budget.categories;
  const allCategories = categoriesQuery.data?.categories;
  const available = useMemo(() => {
    if (!planned || !allCategories) return null;
    const plannedKeys = new Set(planned.map((row) => row.category_key));
    return allCategories
      .map((category) => ({
        ...category,
        childCategory: (category.childCategory ?? []).filter(
          (child) => !plannedKeys.has(child.categoryKey),
        ),
      }))
      .filter((category) => category.childCategory.length > 0);
  }, [allCategories, planned]);
  const failed =
    !available && (categoriesQuery.isError || monthQuery.isError);
  // The budget planned the category after this sheet read it, on another device or in a later month.
  const [alreadyPlanned, setAlreadyPlanned] = useState(false);

  const schema = useMemo(() => createFormSchema(t, locale), [t, locale]);
  const form = useForm<
    z.input<typeof schema>,
    undefined,
    z.output<typeof schema>
  >({
    resolver: zodResolver(schema),
    defaultValues: {
      categoryKey: "",
      amount: "",
      recurrency: Recurrency.MONTHLY,
    },
  });
  const [amount, recurrency] = useWatch({
    control: form.control,
    name: ["amount", "recurrency"],
  });
  const typedAmount =
    typeof amount === "number"
      ? amount
      : (parseLocaleNumber(amount, locale) ?? 0);
  const yearly = typedAmount * convertRecurrencyIntoMonthsInYear(recurrency);

  const onSubmit = async (values: z.output<typeof schema>) => {
    setAlreadyPlanned(false);
    const refreshBudget = () =>
      invalidateBudgets(queryClient, { refresh: () => router.refresh() });
    try {
      await addCategory.mutateAsync({
        budgetKey,
        categoryKey: Number(values.categoryKey),
        amountBudgeted: values.amount,
        recurrency: values.recurrency,
      });
    } catch (error) {
      if (notifyIfRateLimited(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
      } else if (isAxiosError(error) && error.response?.status === 400) {
        setAlreadyPlanned(true);
        await refreshBudget();
      } else {
        toast.error(t("server-error"));
      }
      return;
    }
    await refreshBudget();
    toast.success(t("toast-add-budget-category-success"));
    onClose();
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="flex flex-col gap-0 px-0">
        <SheetHeader className="shrink-0 px-6">
          <SheetTitle>{t("budgetAddCategory.title")}</SheetTitle>
          <SheetDescription>
            {t("budgetAddCategory.description", {
              year: String(currentMonth.year),
            })}
          </SheetDescription>
        </SheetHeader>
        {failed ? (
          <p role="alert" className="text-muted-foreground px-6 py-8 text-sm">
            {t("budgetAddCategory.loadError")}
          </p>
        ) : !available ? (
          <div className="px-6 py-8">
            <Spinner />
          </div>
        ) : available.length === 0 ? (
          <p className="text-muted-foreground px-6 py-8 text-sm">
            {t("budgetAddCategory.none")}
          </p>
        ) : (
          <>
            <Form {...form}>
              <form
                id="budget-add-category-form"
                className="flex min-h-0 flex-col gap-6 overflow-y-auto overscroll-contain px-6 py-8"
                onSubmit={form.handleSubmit(onSubmit)}
              >
                <FormField
                  control={form.control}
                  name="categoryKey"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel required>{t("category")}</FormLabel>
                      <CategoryComboBoxForm
                        categories={available}
                        field={field}
                        onSelect={(value) => {
                          setAlreadyPlanned(false);
                          form.setValue("categoryKey", value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                        }}
                        placeholder={t("select-category")}
                        triggerClassName="w-full"
                        subcategoriesOnly
                      />
                      <FormMessage />
                      {alreadyPlanned ? (
                        <p
                          role="alert"
                          className="text-destructive-text text-sm"
                        >
                          {t("budgetAddCategory.alreadyPlanned")}
                        </p>
                      ) : null}
                    </FormItem>
                  )}
                />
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
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {RECURRENCIES.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {t(option.label)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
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
                        <MoneyInput type="tel" currency={currency} {...field} />
                      </FormControl>
                      <FormDescription>
                        {t("total-yearly-value")}
                        <Colon /> <Amount value={yearly} currency={currency} /> (
                        {t("value-x-recurrence")})
                      </FormDescription>
                      <FormDescription>
                        {t("monthly-value-annualized")}
                        <Colon />{" "}
                        <Amount value={yearly / 12} currency={currency} />
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </form>
            </Form>
            <SheetFooter className="shrink-0 px-6">
              <Button
                type="submit"
                form="budget-add-category-form"
                loading={form.formState.isSubmitting}
              >
                {t("budgetAddCategory.title")}
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
