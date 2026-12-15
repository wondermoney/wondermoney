"use client";

import { useLocale, useTranslations } from "next-intl";

import type { AccountsBalanceCompleteness } from "@/lib/api/account/useAccounts";
import type { BalanceSeriesCompleteness } from "@/lib/api/account/useBalanceSeries";
import type { AmountsCompleteness } from "@/lib/api/completeness";
import { cn } from "@/lib/utils";

/**
 * Says that a total or chart leaves rows/accounts out because their currency has no exchange
 * rate yet, so a partial figure never reads as a whole one, with the automatic-update context.
 * Renders nothing when complete or when the API sent no completeness. For accounts, `scope`
 * distinguishes the Total balance header (`"total"`) from the Balance growth chart (`"chart"`),
 * and `partialDays` notes when accounts are only left out on days without a rate.
 */
export function UnconvertedAmountsNotice({
  completeness,
  scope = "chart",
  className,
}: {
  completeness:
    | AccountsBalanceCompleteness
    | AmountsCompleteness
    | BalanceSeriesCompleteness
    | undefined;
  scope?: "chart" | "total";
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
  const partialDays =
    accounts &&
    scope === "chart" &&
    "partialDays" in completeness &&
    completeness.partialDays === true;
  const key = accounts
    ? scope === "total"
      ? currencies.length > 0
        ? "unconverted-accounts-total"
        : "unconverted-accounts-total-no-currency"
      : partialDays
        ? currencies.length > 0
          ? "unconverted-accounts-partial"
          : "unconverted-accounts-partial-no-currency"
        : currencies.length > 0
          ? "unconverted-accounts"
          : "unconverted-accounts-no-currency"
    : currencies.length > 0
      ? "unconverted-amounts"
      : "unconverted-amounts-no-currency";
  const message =
    currencies.length > 0
      ? t(key, {
          count,
          currencies: new Intl.ListFormat(locale, {
            style: "long",
            type: "conjunction",
          }).format(currencies),
        })
      : t(key, { count });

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
