"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  Form,
  FormContent,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Input } from "@/components/ui/input";
import { LearningTip } from "@/components/ui/learning-tip";
import { MoneyInput } from "@/components/ui/MoneyInput";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Switch } from "@/components/ui/switch";
import Text from "@/components/ui/Typography/Text";
import { zLocaleNumber } from "@/lib/utils/number";

const recurrencyOptions = [
  { value: "MONTHLY", label: "recurrency_monthly" },
  { value: "MONTHLY_14", label: "recurrency_monthly_14" },
  { value: "QUARTERLY", label: "recurrency_quarterly" },
  { value: "ANNUALLY", label: "recurrency_annually" },
  { value: "BI_ANNUALLY", label: "recurrency_biannually" },
];

const createIncomeSchema = (
  t: (key: string) => string,
  locale: string,
  positiveAmount: boolean,
) =>
  z
  .object({
    id: z.string(),
    name: z.string().trim().min(1, t("invalid-name")),
    amount: zLocaleNumber(locale, t("invalid-amount")).pipe(
      positiveAmount
        ? z.number().positive(t("budget-amount-positive"))
        : z.number().min(0, t("invalid-amount")),
    ),
    isRecurrent: z.boolean(),
    recurrency: z
      .enum(["MONTHLY", "MONTHLY_14", "QUARTERLY", "ANNUALLY", "BI_ANNUALLY"])
      .optional(),
  })
  .refine(
    (data) => {
      // If isRecurrent is true, recurrency should be defined
      if (data.isRecurrent) {
        return data.recurrency !== undefined;
      }
      return true;
    },
    {
      message: t("invalid-value"),
      path: ["recurrency"], // path to error message
    },
  );

export type IncomeData = z.infer<ReturnType<typeof createIncomeSchema>> & {
  id: string;
};

type Props = {
  /** The budget's currency code. */
  currency: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  income?: IncomeData;
  /** The frequency a new income starts on. */
  defaultRecurrency?: IncomeData["recurrency"];
  /** Refuses a zero amount, as the API does for a budget that already exists. */
  positiveAmount?: boolean;
  /** Either may save the income first: one that answers false did not, and the dialog stays open. */
  onNewIncomeCreated?: (income: IncomeData) => void | Promise<boolean>;
  onIncomeEdited?: (income: IncomeData) => void | Promise<boolean>;
};

const IncomeNewEditDialog: React.FC<Props> = ({
  currency,
  open,
  setOpen,
  income,
  defaultRecurrency = "ANNUALLY",
  positiveAmount = false,
  onNewIncomeCreated,
  onIncomeEdited,
}) => {
  const t = useTranslations();
  const locale = useLocale();
  const schema = useMemo(
    () => createIncomeSchema(t, locale, positiveAmount),
    [t, locale, positiveAmount],
  );
  const methods = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      id: "",
      name: income?.name ?? "",
      amount: income?.amount ?? 0,
      isRecurrent: income?.isRecurrent ?? true,
      recurrency: income?.recurrency ?? defaultRecurrency,
    },
  });

  const isRecurrent = useWatch({
    control: methods.control,
    name: "isRecurrent",
  });

  const onSubmit: SubmitHandler<IncomeData> = async (data) => {
    const saved =
      income !== undefined
        ? onIncomeEdited?.({ ...data, id: income.id })
        : onNewIncomeCreated?.({ ...data, id: Date.now().toString() });
    if (saved && !(await saved)) return;

    setOpen(false);
    methods.reset();
  };

  return (
    <DrawerDialog
      mobileForm="single-action"
      open={open}
      onOpenChange={(next) => {
        if (!next) methods.reset();
        setOpen(next);
      }}
      title={income ? t("edit-income-stream") : t("new-income-stream")}
      footer={
        <Button
          type="submit"
          loading={methods.formState.isSubmitting}
          form="new-income-form"
        >
          {income ? t("save") : t("add-income")}
        </Button>
      }
    >
      <Form {...methods}>
        <FormContent
          onSubmit={(event) => {
            // This dialog is portalled into `document.body` by Radix,
            // but React re-dispatches synthetic events along the
            // *component* tree, not the DOM tree — a `submit` fired here
            // still bubbles up to the wizard income step's own `<form>`,
            // even though the two elements are unrelated in the DOM.
            // Without stopping it, submitting this dialog also submits the
            // outer step: `useCreateBudget` fires immediately, using
            // whatever `incomes` the outer form happened to hold at that
            // instant rather than the value just entered here, and the
            // wizard silently advances a step no one asked it to advance.
            event.stopPropagation();
            return methods.handleSubmit(onSubmit)(event);
          }}
          id="new-income-form"
        >
          <FormField
            control={methods.control}
            name="isRecurrent"
            render={({ field }) => (
              <FormItem className="flex flex-row items-center justify-between">
                <FormLabel required>{t("is-recurrent-income")}</FormLabel>
                <FormControl>
                  <Switch
                    data-testid="budget-income-recurring"
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {!isRecurrent ? (
            <p className="text-muted-foreground text-sm">{t("one-time-income")}</p>
          ) : (
            <FormField
              control={methods.control}
              name="recurrency"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("recurrence")}</FormLabel>
                  <LearningTip
                    tooltip={t("recurrence-tooltip")}
                    ariaLabel={t("recurrence-help-label")}
                  >
                    {t("recurrence-help")}
                  </LearningTip>
                  <Select
                    onValueChange={field.onChange}
                    value={field.value}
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
                            {/* Radix portals this label into the trigger. Keep
                                the node it removes stable under translation. */}
                            <span>{t(r.label)}</span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          <FormField
            control={methods.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("name")}</FormLabel>
                <FormControl>
                  <Input placeholder={t("name")} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={methods.control}
            name="amount"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("amount")}</FormLabel>
                <FormControl>
                  <MoneyInput
                    type="tel"
                    currency={currency}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </FormContent>
      </Form>
    </DrawerDialog>
  );
};

export default IncomeNewEditDialog;
