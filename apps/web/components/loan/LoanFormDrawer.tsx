"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { addMonths } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import DatePicker from "@/components/ui/DatePicker";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  Form,
  FormContent,
  FormControl,
  FormDescription,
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import useCurrencies from "@/lib/api/account/useCurrencies";
import { getApiErrorMessage, isDemoReadOnlyError } from "@/lib/api/errors";
import type {
  CreateLoanRequest,
  LoanAmortizationMethod,
  LoanDetail,
  LoanListItem,
  LoanRateType,
  LoanType,
} from "@/lib/api/loan/types";
import useCreateLoan from "@/lib/api/loan/useCreateLoan";
import useUpdateLoan from "@/lib/api/loan/useUpdateLoan";
import type { ManualAsset } from "@/lib/api/manual-asset/types";
import useManualAssets from "@/lib/api/manual-asset/useManualAssets";
import useNetWorth from "@/lib/api/net-worth/useNetWorth";
import {
  formatDateInputValue,
  parseDateInputValue,
} from "@/lib/loans/calendar-day";
import { LOAN_TYPE_LABEL_KEY } from "@/lib/loans/loan-labels";
import { roundedHundredths } from "@/lib/utils/decimal-rounding";
import {
  formatLocaleNumberInput,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "@/lib/utils/number";

/** The loan's own rate (before any rate change); older payloads only carry today's. */
function initialRateBps(
  loan: LoanListItem | LoanDetail | null | undefined,
): number | null | undefined {
  if (!loan) return undefined;
  return loan.initialAnnualInterestRateBps !== undefined
    ? loan.initialAnnualInterestRateBps
    : loan.annualInterestRateBps;
}

/** The secured-asset picker's value for "not secured": a Select item cannot be empty. */
const NO_SECURED_ASSET = "none";

/**
 * The assets a loan can be secured against: every asset still held, plus the one it
 * is secured against now even when that is archived (or no longer in the list), so
 * opening the form never silently drops the link.
 */
function securedAssetOptions(
  assets: ManualAsset[],
  current: LoanListItem["securedAsset"] | undefined,
): Array<{ key: number; name: string }> {
  const options = assets
    .filter((asset) => !asset.archived || asset.manualAssetKey === current?.key)
    .map((asset) => ({ key: asset.manualAssetKey, name: asset.name }));
  if (current && !options.some((option) => option.key === current.key))
    options.push({ key: current.key, name: current.name });
  return options;
}

/**
 * Derive a `yyyy-mm-dd` maturity date by adding `termMonths` whole months to
 * `openingBalanceDate`. The backend has no server-side derivation of its own
 * (maturityDate is purely optional there) and rejects an empty string, so
 * when we can compute a sensible value from the term we send it; otherwise
 * we omit the field entirely rather than send `""`.
 */
function computeMaturityDate(
  openingBalanceDate: string,
  termMonths: number | undefined,
): string | undefined {
  if (!termMonths) return undefined;
  const start = parseDateInputValue(openingBalanceDate);
  if (!start) return undefined;
  return formatDateInputValue(addMonths(start, termMonths));
}

/**
 * Amounts and the rate are typed in the reader's locale ("1.234,56" for pt and
 * es); unreadable input is `invalidAmount`, never another number.
 */
function buildBaseSchema(
  t: (key: string) => string,
  locale: string,
  invalidAmount: string,
  hasPaymentDay: boolean,
) {
  const invalidTerm = t("validation.validTerm");
  const amount = () => zLocaleNumber(locale, invalidAmount);
  const optionalAmount = () => zOptionalLocaleNumber(locale, invalidAmount);
  return z.object({
    name: z.string().min(1, t("validation.required")),
    type: z.enum([
      "MORTGAGE",
      "AUTO_LOAN",
      "PERSONAL_LOAN",
      "STUDENT_LOAN",
      "OTHER",
    ]),
    amortizationMethod: z.enum(["FRENCH", "CONSTANT_PRINCIPAL"]),
    providerName: z.string().max(255).optional(),
    currencyKey: z.coerce
      .number<number | "">({ error: t("validation.currencyRequired") })
      .int(t("validation.currencyRequired"))
      .positive(t("validation.currencyRequired")),
    openingPrincipalBalance: amount().pipe(
      z.number().min(0, invalidAmount),
    ),
    openingBalanceDate: z.string().min(1, t("validation.required")),
    // Amount originally borrowed at origination — distinct from, and
    // optionally greater than or equal to, openingPrincipalBalance (the
    // balance as of openingBalanceDate). See the cross-field check below.
    originalPrincipal: optionalAmount().pipe(
      z.number().min(0, invalidAmount).optional(),
    ),
    paymentDayOfMonth: z.string().trim().refine(
      // PATCH cannot clear a saved day. An empty field is valid until a day is set.
      (day) => day === "" ? !hasPaymentDay : /^(0?[1-9]|[12]\d|3[01])$/.test(day),
      t("validation.validPaymentDay"),
    ),
    regularPaymentAmount: optionalAmount().pipe(
      z.number().positive(t("validation.positiveAmount")).optional(),
    ),
    // Entered as a percentage (e.g. 3.5 for 3.5%); converted to the
    // basis-points integer the API expects (`annualInterestRateBps`) on
    // submit — see `submit()`.
    interestRatePercent: optionalAmount().pipe(
      z
        .number()
        .min(0, t("validation.validRate"))
        .max(100, t("validation.validRate"))
        .optional(),
    ),
    rateType: z.enum(["FIXED", "VARIABLE", "UNKNOWN"]),
    termMonths: z.coerce
      .number<number>({ error: invalidTerm })
      .int(invalidTerm)
      .positive(invalidTerm)
      .optional(),
    includeInNetWorth: z.boolean(),
    // An asset's key, or NO_SECURED_ASSET.
    securedAssetKey: z.string(),
    notes: z.string().optional(),
  });
}
type FormInput = z.input<ReturnType<typeof buildBaseSchema>>;
type FormValues = z.output<ReturnType<typeof buildBaseSchema>>;
export default function LoanFormDrawer({
  open,
  onOpenChange,
  loan,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loan?: LoanListItem | LoanDetail | null;
}) {
  const t = useTranslations("loans");
  const tCommon = useTranslations();
  const locale = useLocale();
  const createMutation = useCreateLoan();
  const updateMutation = useUpdateLoan();
  const { data: currenciesData } = useCurrencies({ enabled: open });
  const currencies = currenciesData?.currencies ?? [];
  const { data: netWorthData } = useNetWorth({ enabled: open });
  const baseCurrencyKey = currencies.find(
    (currency) => currency.code === netWorthData?.netWorth.currencyCode,
  )?.currencyKey;
  const { data: assetsData } = useManualAssets({ enabled: open });
  const currentSecuredAsset = loan?.securedAsset ?? null;
  const assetOptions = securedAssetOptions(
    assetsData?.assets ?? [],
    currentSecuredAsset,
  );
  const defaultValues = useMemo<FormInput>(() => {
    const initialRate = initialRateBps(loan);
    return {
      name: loan?.name ?? "",
      type: loan?.type ?? "PERSONAL_LOAN",
      amortizationMethod: loan?.amortizationMethod ?? "FRENCH",
      providerName: loan?.providerName ?? "",
      currencyKey: loan?.currency.currencyKey ?? "",
      openingPrincipalBalance: loan?.openingPrincipalBalance ?? 0,
      openingBalanceDate:
        (loan as LoanDetail | undefined)?.openingBalanceDate?.slice(0, 10) ??
        (loan ? "" : formatDateInputValue(new Date())),
      // Leave unset by default rather than defaulting to 0 — 0 would fail
      // the backend's originalPrincipal >= openingPrincipalBalance check
      // for any loan with a positive balance, and the field is genuinely
      // optional (see the schema comment above).
      originalPrincipal: loan?.originalPrincipal ?? undefined,
      regularPaymentAmount: loan?.regularPaymentAmount ?? undefined,
      paymentDayOfMonth: String(loan?.paymentDayOfMonth ?? ""),
      // annualInterestRateBps is stored server-side as basis points; the
      // form field is a percentage, so convert on the way in (divide by
      // 100) and back on the way out (multiply by 100, see `submit()`).
      // The field is the loan's own rate, which applies until its first
      // rate change; `annualInterestRateBps` is today's, and saving it here
      // would rewrite the rate before every change.
      interestRatePercent: initialRate != null ? initialRate / 100 : undefined,
      rateType: (loan as LoanDetail | undefined)?.rateType ?? "FIXED",
      termMonths: loan?.termMonths ?? undefined,
      includeInNetWorth: loan?.includeInNetWorth ?? true,
      securedAssetKey: loan?.securedAsset
        ? String(loan.securedAsset.key)
        : NO_SECURED_ASSET,
      notes: loan?.notes ?? "",
    };
  }, [loan]);
  const hasPaymentDay = loan?.paymentDayOfMonth != null;
  const schema = useMemo(
    () =>
      buildBaseSchema(t, locale, tCommon("invalid-amount"), hasPaymentDay).superRefine(
        (data, ctx) => {
          if (
            data.originalPrincipal != null &&
            data.originalPrincipal < data.openingPrincipalBalance
          ) {
            ctx.addIssue({
              code: "custom",
              message: t("validation.originalPrincipalTooLow"),
              path: ["originalPrincipal"],
            });
          }
        },
      ),
    [t, tCommon, locale, hasPaymentDay],
  );
  const form = useForm<FormInput, undefined, FormValues>({
    resolver: zodResolver(schema),
    defaultValues,
  });
  const { dirtyFields } = form.formState;
  const draftKey = open ? loan?.loanKey ?? "new" : null;
  const previousDraft = useRef<typeof draftKey>(null);
  useEffect(() => {
    if (draftKey !== null) {
      form.reset(defaultValues, { keepDirtyValues: previousDraft.current === draftKey });
    }
    previousDraft.current = draftKey;
  }, [draftKey, defaultValues, form]);
  useEffect(() => {
    if (open && !loan && baseCurrencyKey && !form.getValues("currencyKey")) {
      form.setValue("currencyKey", baseCurrencyKey);
    }
  }, [open, loan, baseCurrencyKey, form]);
  const currencyKey = useWatch({ control: form.control, name: "currencyKey" });
  const openingDate = useWatch({ control: form.control, name: "openingBalanceDate" });
  const term = Number(useWatch({ control: form.control, name: "termMonths" }));
  const maturity = loan?.maturityDate && !dirtyFields.openingBalanceDate && !dirtyFields.termMonths
    ? loan.maturityDate.slice(0, 10)
    : Number.isSafeInteger(term) && term > 0 && term <= 1200
      ? computeMaturityDate(openingDate, term)
      : undefined;
  const currencyCode = currencies.find(
    (currency) => currency.currencyKey === Number(currencyKey),
  )?.code;
  const currencyOptions = currencies.map((currency) => ({
    value: String(currency.currencyKey),
    label: currency.code,
  }));
  const optionalNumber = (value: string) => (value === "" ? undefined : value);
  const submit = async (values: FormValues) => {
    const scheduleChanged = !loan || dirtyFields.openingBalanceDate || dirtyFields.termMonths;
    const paymentDay = values.paymentDayOfMonth ? Number(values.paymentDayOfMonth) : undefined;
    const securedAssetKey =
      values.securedAssetKey === NO_SECURED_ASSET
        ? null
        : Number(values.securedAssetKey);
    const payload: CreateLoanRequest = {
      name: values.name,
      type: values.type,
      amortizationMethod: values.amortizationMethod,
      providerName: values.providerName?.trim() || (loan ? "" : undefined),
      currencyKey: values.currencyKey,
      openingPrincipalBalance: values.openingPrincipalBalance,
      openingBalanceDate: values.openingBalanceDate,
      originalPrincipal: values.originalPrincipal ?? undefined,
      regularPaymentAmount: values.regularPaymentAmount ?? undefined,
      ...(paymentDay !== undefined && paymentDay !== loan?.paymentDayOfMonth
        ? { paymentDayOfMonth: paymentDay }
        : {}),
      // Percent -> basis points; the API stores an integer number of bps.
      annualInterestRateBps:
        values.interestRatePercent != null
          ? roundedHundredths(values.interestRatePercent)
          : undefined,
      rateType: values.rateType,
      termMonths: values.termMonths ?? undefined,
      // The maturity preview is derived from the
      // term when possible instead of ever sending "" (see
      // `computeMaturityDate`'s comment for why the empty string breaks
      // the backend's date parser).
      ...(scheduleChanged
        ? {
            maturityDate: computeMaturityDate(
              values.openingBalanceDate,
              values.termMonths,
            ),
          }
        : {}),
      includeInNetWorth: values.includeInNetWorth,
      notes: loan ? values.notes : values.notes || undefined,
      // Sent only when it changes: a new loan sends the asset it is secured
      // against, an edit the new one or `null` to unlink. Leaving it out keeps
      // the link, which an edit that did not touch it must not resend.
      ...(securedAssetKey !== (currentSecuredAsset?.key ?? null)
        ? { securedAssetKey }
        : {}),
    };
    try {
      if (loan) {
        const changes = Object.fromEntries(
          Object.entries(payload).filter(([field, value]) => {
            if (value === undefined) return false;
            if (field === "maturityDate") return scheduleChanged;
            if (field === "annualInterestRateBps") return dirtyFields.interestRatePercent;
            return Object.hasOwn(dirtyFields, field);
          }),
        );
        await updateMutation.mutateAsync({
          loanId: loan.loanKey,
          payload: changes,
        });
      } else await createMutation.mutateAsync(payload);
      onOpenChange(false);
    } catch (error) {
      if (isDemoReadOnlyError(error)) {
        toast.error(tCommon("demo-read-only-title"), {
          description: tCommon("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }

      toast.error(getApiErrorMessage(error) ?? tCommon("server-error"));
    }
  };
  return (
    <DrawerDialog
      mobileForm="single-action"
      open={open}
      onOpenChange={onOpenChange}
      title={loan ? t("actions.edit") : t("actions.add")}
      footer={
        <Button
          form="loan-form"
          type="submit"
          loading={createMutation.isPending || updateMutation.isPending}
        >
          {loan ? t("actions.save") : t("actions.add")}
        </Button>
      }
    >
      <Form {...form}>
        <FormContent id="loan-form" onSubmit={form.handleSubmit(submit)}>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.name")}</FormLabel>
                <FormControl>
                  <Input {...field} placeholder={t("fields.namePlaceholder")} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="providerName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.lender")}</FormLabel>
                <FormControl>
                  <Input {...field} maxLength={255} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.type")}</FormLabel>
                <Select
                  onValueChange={field.onChange}
                  value={field.value}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {(
                      [
                        "MORTGAGE",
                        "AUTO_LOAN",
                        "PERSONAL_LOAN",
                        "STUDENT_LOAN",
                        "OTHER",
                      ] satisfies LoanType[]
                    ).map((v) => (
                      <SelectItem key={v} value={v}>
                        {t(`types.${LOAN_TYPE_LABEL_KEY[v]}`)}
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
            name="amortizationMethod"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.amortizationMethod")}</FormLabel>
                <Select
                  onValueChange={field.onChange}
                  value={field.value}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {(
                      [
                        "FRENCH",
                        "CONSTANT_PRINCIPAL",
                      ] satisfies LoanAmortizationMethod[]
                    ).map((v) => (
                      <SelectItem key={v} value={v}>
                        {t(
                          `methods.${v === "FRENCH" ? "french" : "constantPrincipal"}`,
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormDescription>
                  {t("fields.amortizationMethodHint")}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="openingPrincipalBalance"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.principal")}</FormLabel>
                <FormControl>
                  {/* The currency is chosen here, once; the other amounts
                      show it but do not repeat the picker. */}
                  <MoneyInput
                    {...field}
                    currencyPicker={{
                      value: String(currencyKey),
                      onChange: (value) =>
                        form.setValue("currencyKey", Number(value), {
                          shouldDirty: true,
                          shouldValidate: true,
                        }),
                      options: currencyOptions,
                      label: t("fields.currency"),
                      error: form.formState.errors.currencyKey?.message,
                    }}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="originalPrincipal"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.originalPrincipal")}</FormLabel>
                <FormControl>
                  <MoneyInput
                    {...field}
                    currency={currencyCode}
                    value={field.value ?? ""}
                  />
                </FormControl>
                <FormDescription>
                  {t("fields.originalPrincipalHint")}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="regularPaymentAmount"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.installment")}</FormLabel>
                <FormControl>
                  <MoneyInput
                    {...field}
                    currency={currencyCode}
                    value={field.value ?? ""}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="paymentDayOfMonth"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.paymentDay")}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    inputMode="numeric"
                    placeholder={hasPaymentDay ? undefined : t("fields.paymentDayPlaceholder")}
                    className="font-mono"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="interestRatePercent"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.interestRate")}</FormLabel>
                <FormControl>
                  <Input
                    inputMode="decimal"
                    placeholder={t("fields.interestRatePlaceholder")}
                    className="text-right font-mono"
                    endAdornment={<span className="font-mono">%</span>}
                    {...field}
                    value={formatLocaleNumberInput(field.value, locale)}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="rateType"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.rateType")}</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {(
                      ["FIXED", "VARIABLE", "UNKNOWN"] satisfies LoanRateType[]
                    ).map((rate) => (
                      <SelectItem key={rate} value={rate}>
                        {t(`rateTypes.${rate}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {field.value === "VARIABLE" ? (
                  <FormDescription>
                    {t("fields.rateTypeVariableHelp")}
                  </FormDescription>
                ) : null}
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="termMonths"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.termMonths")}</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    step="1"
                    min="1"
                    inputMode="numeric"
                    placeholder={t("fields.termMonthsPlaceholder")}
                    className="font-mono"
                    {...field}
                    value={field.value ?? ""}
                    onChange={(e) =>
                      field.onChange(optionalNumber(e.target.value))
                    }
                  />
                </FormControl>
                {maturity && (
                  <FormDescription>
                    {t("fields.maturity")} {maturity}
                  </FormDescription>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="openingBalanceDate"
            render={({ field }) => (
              <FormItem className="flex flex-col">
                <FormLabel required>{t("fields.startDate")}</FormLabel>
                <DatePicker
                  form
                  inModal
                  value={parseDateInputValue(field.value)}
                  onSelect={(date) =>
                    field.onChange(formatDateInputValue(date))
                  }
                  placeholder={t("fields.startDatePlaceholder")}
                />
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="securedAssetKey"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.securedAsset")}</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value={NO_SECURED_ASSET}>
                      {t("fields.securedAssetNone")}
                    </SelectItem>
                    {assetOptions.map((asset) => (
                      <SelectItem key={asset.key} value={String(asset.key)}>
                        {asset.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormDescription>
                  {t("fields.securedAssetHint")}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="includeInNetWorth"
            render={({ field }) => (
              <FormItem className="flex-row items-center justify-between">
                <FormLabel className="mb-0">
                  {t("fields.includeInNetWorth")}
                </FormLabel>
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
            name="notes"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("fields.notes")}</FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    placeholder={t("fields.notesPlaceholder")}
                  />
                </FormControl>
              </FormItem>
            )}
          />
        </FormContent>
      </Form>
    </DrawerDialog>
  );
}
