"use client";

import { zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { LeadStat } from "@/components/ui/PageLead";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

/**
 * What a year may spend on top of its plans, each figure only when there is
 * one: what its first month carries in from the year before, and the
 * adjustments of its months.
 */
export function YearExtraStats({
  rolledOver,
  adjustment,
  currency,
}: {
  rolledOver: number;
  adjustment: number;
  currency: SupportedCurrencyCodes;
}) {
  const t = useTranslations("budgetForecast");
  return (
    <>
      {zeroIfUnshown(rolledOver, currency) === 0 ? null : (
        <LeadStat label={t("carried")}>
          <Amount value={rolledOver} currency={currency} />
        </LeadStat>
      )}
      {zeroIfUnshown(adjustment, currency) === 0 ? null : (
        <LeadStat label={t("adjustments")}>
          <Amount value={adjustment} currency={currency} />
        </LeadStat>
      )}
    </>
  );
}
