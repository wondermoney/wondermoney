"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useFormContext } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { MoneyInput } from "@/components/ui/MoneyInput";
import useRedemptionEstimate from "@/lib/api/portfolio/useRedemptionEstimate";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";
import { formatLocaleNumberInput, parseLocaleNumber } from "@/lib/utils/number";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

interface RedemptionAmountOptions {
  assetSymbol: string;
  /** Whether the form is recording the redemption of a savings certificate. */
  enabled: boolean;
  /** Writes the form's `amountReceived`. Stable between renders. */
  fill: (value: string) => void;
  portfolioId: number;
  /** The principal as typed. */
  principal: number | string | undefined;
  /**
   * The redemption being edited, as saved: its amount (none when it was never given) stands
   * until the person changes the principal or the amount.
   */
  recorded?: { amount?: number; principal: number };
  /** ISO 8601. */
  transactionDate?: string;
  transactionId?: number;
}

export interface RedemptionAmount {
  estimate: number | null;
  /** The amount is about to be filled in, so what the field holds is not final. */
  isFilling: boolean;
  isPending: boolean;
  onEdited: () => void;
}

/**
 * Fills a redemption's amount received with the app's estimate, again whenever the principal,
 * the date or the série changes, until the person types an amount of their own.
 */
export function useRedemptionAmount({
  assetSymbol,
  enabled,
  fill,
  portfolioId,
  principal,
  recorded,
  transactionDate,
  transactionId,
}: RedemptionAmountOptions): RedemptionAmount {
  const locale = useLocale();
  const [isEdited, setIsEdited] = useState(false);
  if (!enabled && isEdited) setIsEdited(false);

  const quantity =
    typeof principal === "string"
      ? parseLocaleNumber(principal, locale)
      : (principal ?? null);
  const settledQuantity = useDebouncedValue(quantity, 300);
  const canEstimate =
    enabled &&
    portfolioId > 0 &&
    assetSymbol !== "" &&
    transactionDate !== undefined &&
    quantity !== null &&
    quantity > 0;
  const isSettled = settledQuantity === quantity;
  const query = useRedemptionEstimate(
    canEstimate && isSettled
      ? { assetSymbol, portfolioId, quantity, transactionDate, transactionId }
      : null,
  );
  const isPending = canEstimate && (!isSettled || query.isFetching);
  const estimate = isPending ? null : (query.data?.estimatedAmount ?? null);

  const isAsRecorded =
    recorded !== undefined && quantity === recorded.principal;
  const amount = isAsRecorded ? recorded.amount : estimate;
  const filled = enabled ? formatLocaleNumberInput(amount, locale) : "";
  useEffect(() => {
    if (!isEdited) fill(filled);
  }, [fill, filled, isEdited]);

  return {
    estimate,
    isFilling: isPending && !isEdited && !isAsRecorded,
    isPending,
    onEdited: () => setIsEdited(true),
  };
}

/** What a savings certificate's redemption paid, beside the app's estimate of it. */
export function RedemptionAmountField({
  estimate,
  isPending,
  labelClassName,
  onEdited,
}: RedemptionAmount & { labelClassName?: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const formatCurrency = useFormatCurrency();
  const { control } = useFormContext<{ amountReceived?: number | string }>();

  return (
    <FormField
      control={control}
      name="amountReceived"
      render={({ field }) => {
        const estimateText = formatLocaleNumberInput(estimate, locale);
        const change = (value: string) => {
          onEdited();
          field.onChange(value);
        };
        return (
          <FormItem>
            <FormLabel className={labelClassName}>
              {t("portfolio-ca-amount-received-label")}
            </FormLabel>
            <FormControl>
              <MoneyInput
                type="tel"
                currency="EUR"
                {...field}
                onChange={(event) => change(event.target.value)}
                value={field.value ?? ""}
              />
            </FormControl>
            <FormDescription aria-live="polite">
              {isPending
                ? t("portfolio-ca-amount-received-estimating")
                : estimate === null
                  ? t("portfolio-ca-amount-received-no-estimate")
                  : t("portfolio-ca-amount-received-estimate", {
                      amount: formatCurrency(estimate, "EUR"),
                    })}
            </FormDescription>
            {estimate !== null && field.value !== estimateText ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => change(estimateText)}
              >
                {t("portfolio-ca-amount-received-use-estimate")}
              </Button>
            ) : null}
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}
