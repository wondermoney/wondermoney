"use client";

import { useLocale, useTranslations } from "next-intl";

import type { BalanceSeriesCompleteness } from "@/lib/api/account/useBalanceSeries";
import type { AmountsCompleteness } from "@/lib/api/completeness";
import { cn } from "@/lib/utils";

/**
 * Says that a total leaves rows out because their currency has no exchange
 * rate yet, so a partial total never reads as a whole one, with the automatic-update context. Renders
 * nothing when the total is complete or the API sent no completeness. A balance chart's
 * completeness counts accounts rather than transactions, and is named as such.
 */
export function UnconvertedAmountsNotice({
  completeness,
  className,
}: {
  completeness: AmountsCompleteness | BalanceSeriesCompleteness | undefined;
  className?: string;
}) {
  const t = useTranslations();
  const tFx = useTranslations("fx");
  const locale = useLocale();
  if (!completeness || completeness.isComplete) return null;

  const currencies = completeness.unconvertedCurrencies ?? [];
  const accounts = "unconvertedAccounts" in completeness;
  const count = accounts
    ? completeness.unconvertedAccounts
    : completeness.unconvertedTransactions;
  const message =
    currencies.length > 0
      ? t(accounts ? "unconverted-accounts" : "unconverted-amounts", {
          count,
          currencies: new Intl.ListFormat(locale, {
            style: "long",
            type: "conjunction",
          }).format(currencies),
        })
      : t(
          accounts
            ? "unconverted-accounts-no-currency"
            : "unconverted-amounts-no-currency",
          { count },
        );

  return (
    <p role="note" className={cn("text-muted-foreground text-sm", className)}>
      {message}
      {currencies.length > 0 ? (
        <>
          {" "}
          <span>{tFx("automatic-rates")}</span>
        </>
      ) : null}
    </p>
  );
}
