"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { CategoryComboBoxForm } from "@/components/CategoryComboBoxForm";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Input } from "@/components/ui/input";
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
import useConfigs from "@/lib/api/configs/useConfigs";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import {
  type UpdateRecurringRequest,
  useUpdateRecurring,
} from "@/lib/api/recurring/useRecurringMutations";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { zOptionalLocaleNumber } from "@/lib/utils/number";

const NAME_MAX_LENGTH = 255;
const TYPES = ["bill", "subscription"] as const;
const CADENCES = [
  "weekly",
  "biweekly",
  "monthly",
  "quarterly",
  "yearly",
] as const;
const AMOUNT_TYPES = ["fixed", "variable"] as const;

type RecurringTranslator = ReturnType<typeof useTranslations<"recurring">>;

const createFormSchema = (t: RecurringTranslator, locale: string) => {
  const amount = () =>
    zOptionalLocaleNumber(locale, t("amountInvalid"))
      .refine(
        (value) => value === undefined || value >= 0,
        t("amountInvalid"),
      )
      // The other amount type's fields are not in the form at all.
      .optional();
  return z
    .object({
      displayName: z
        .string()
        .trim()
        .min(1, t("nameInvalid"))
        .max(NAME_MAX_LENGTH, t("nameInvalid")),
      type: z.enum(TYPES),
      cadence: z.enum(CADENCES),
      amountType: z.enum(AMOUNT_TYPES),
      expectedAmount: amount(),
      expectedAmountMin: amount(),
      expectedAmountMax: amount(),
      categoryKey: z.string(),
    })
    .refine(
      (values) =>
        values.amountType === "fixed" ||
        values.expectedAmountMin === undefined ||
        values.expectedAmountMax === undefined ||
        values.expectedAmountMin <= values.expectedAmountMax,
      { message: t("rangeInvalid"), path: ["expectedAmountMax"] },
    );
};

type FormSchema = z.output<ReturnType<typeof createFormSchema>>;

/**
 * What the person changed. The amounts go together with their type: a fixed payment has one
 * expected amount and no range, a variable one the reverse, as the phone app sends them.
 */
function changesOf(
  item: RecurringItem,
  values: FormSchema,
): Omit<UpdateRecurringRequest, "recurringSeriesKey"> {
  const fixed = values.amountType === "fixed";
  const amounts = {
    expectedAmount: fixed ? (values.expectedAmount ?? null) : null,
    expectedAmountMin: fixed ? null : (values.expectedAmountMin ?? null),
    expectedAmountMax: fixed ? null : (values.expectedAmountMax ?? null),
  };
  const amountChanged =
    values.amountType !== item.amountType ||
    (fixed
      ? amounts.expectedAmount !== (item.expectedAmount ?? null)
      : amounts.expectedAmountMin !== (item.expectedAmountMin ?? null) ||
        amounts.expectedAmountMax !== (item.expectedAmountMax ?? null));
  const categoryKey = values.categoryKey ? Number(values.categoryKey) : null;

  return {
    ...(values.displayName !== item.displayName
      ? { displayName: values.displayName }
      : {}),
    ...(values.type !== item.type ? { type: values.type } : {}),
    ...(values.cadence !== item.cadence ? { cadence: values.cadence } : {}),
    ...(amountChanged ? { amountType: values.amountType, ...amounts } : {}),
    ...(categoryKey !== (item.category?.categoryKey ?? null)
      ? { categoryKey }
      : {}),
  };
}

/**
 * Corrects a detected recurring payment. Mount it per item; `onClose` unmounts it. Saving one still
 * to be reviewed confirms it: detection rewrites a payment nobody confirmed, correction and all.
 */
export function RecurringEditSheet({
  item: currentItem,
  currencyCode,
  onClose,
}: {
  item: RecurringItem;
  currencyCode?: string;
  onClose: () => void;
}) {
  // As it was when the sheet opened: only what the person changed since is sent, whatever is read
  // again meanwhile.
  const [item] = useState(currentItem);
  const confirms = item.status === "candidate";
  const t = useTranslations("recurring");
  const tCommon = useTranslations();
  const locale = useLocale();
  const notifyIfRateLimited = useRateLimitToast();
  const updateRecurring = useUpdateRecurring();
  const configs = useConfigs();
  const categories = configs.data?.categories ?? [];
  const schema = useMemo(() => createFormSchema(t, locale), [t, locale]);
  const form = useForm<z.input<typeof schema>, undefined, FormSchema>({
    resolver: zodResolver(schema),
    defaultValues: {
      displayName: item.displayName,
      type: item.type,
      cadence: item.cadence,
      amountType: item.amountType,
      expectedAmount: item.expectedAmount ?? "",
      expectedAmountMin: item.expectedAmountMin ?? "",
      expectedAmountMax: item.expectedAmountMax ?? "",
      categoryKey: item.category ? String(item.category.categoryKey) : "",
    },
  });
  const amountType = useWatch({ control: form.control, name: "amountType" });

  const onSubmit = async (values: FormSchema) => {
    const changes = {
      ...changesOf(item, values),
      ...(confirms ? { status: "confirmed" as const } : {}),
    };
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    try {
      await updateRecurring.mutateAsync({
        recurringSeriesKey: item.recurringSeriesKey,
        ...changes,
      });
      toast.success(t("editSuccess"));
      onClose();
    } catch (error) {
      if (notifyIfRateLimited(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(tCommon("demo-read-only-title"), {
          description: tCommon("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(t("editError"));
    }
  };

  const selectField = <TValue extends string>(
    name: "type" | "cadence" | "amountType",
    label: string,
    options: readonly { value: TValue; label: string }[],
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <Select onValueChange={field.onChange} defaultValue={field.value}>
            <FormControl>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormItem>
      )}
    />
  );
  const amountField = (
    name: "expectedAmount" | "expectedAmountMin" | "expectedAmountMax",
    label: string,
  ) => (
    <FormField
      control={form.control}
      name={name}
      // A bad figure left in the other amount type's field must not block saving this one.
      shouldUnregister
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <MoneyInput currency={currencyCode} {...field} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="flex flex-col gap-0 px-0">
        <SheetHeader className="shrink-0 px-6">
          <SheetTitle>{t("editTitle")}</SheetTitle>
          <SheetDescription>
            {t("editDescription")}
            {confirms ? ` ${t("editConfirms")}` : null}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id="recurring-edit-form"
            className="flex min-h-0 flex-col gap-6 overflow-y-auto overscroll-contain px-6 py-8"
            onSubmit={form.handleSubmit(onSubmit)}
          >
            <FormField
              control={form.control}
              name="displayName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tCommon("name")}</FormLabel>
                  <FormControl>
                    <Input maxLength={NAME_MAX_LENGTH} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {selectField("type", tCommon("type"), [
              { value: "bill", label: t("bill") },
              { value: "subscription", label: t("subscription") },
            ])}
            {selectField(
              "cadence",
              t("frequency"),
              CADENCES.map((value) => ({ value, label: t(value) })),
            )}
            {selectField("amountType", t("amount"), [
              { value: "fixed", label: t("amountFixed") },
              { value: "variable", label: t("amountVariable") },
            ])}
            {amountType === "fixed" ? (
              amountField("expectedAmount", t("expectedCharge"))
            ) : (
              <>
                {amountField("expectedAmountMin", t("amountMinimum"))}
                {amountField("expectedAmountMax", t("amountMaximum"))}
              </>
            )}
            <FormField
              control={form.control}
              name="categoryKey"
              render={({ field }) => (
                <FormItem className="items-start">
                  <FormLabel>{tCommon("category")}</FormLabel>
                  {configs.isError && !configs.data ? (
                    <p className="text-muted-foreground text-sm">
                      {t("categoriesUnavailable")}
                    </p>
                  ) : (
                    <>
                      <CategoryComboBoxForm
                        categories={categories}
                        field={field}
                        onSelect={field.onChange}
                        placeholder={t("uncategorized")}
                        triggerClassName="w-full"
                      />
                      {field.value ? (
                        <Button
                          type="button"
                          variant="link"
                          className="mt-1 h-auto p-0 max-sm:min-h-11"
                          onClick={() => field.onChange("")}
                        >
                          {t("uncategorized")}
                        </Button>
                      ) : null}
                    </>
                  )}
                </FormItem>
              )}
            />
          </form>
        </Form>
        <SheetFooter className="shrink-0 px-6">
          <Button
            type="submit"
            form="recurring-edit-form"
            loading={form.formState.isSubmitting}
          >
            {tCommon("save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
