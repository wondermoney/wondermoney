"use client";

import { zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { LeadStat } from "@/components/ui/PageLead";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/RuledSection";
import { shareOf } from "@/lib/utils/budget";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";
import { useFormatShare } from "@/lib/utils/useFormatShare";

/**
 * The whole year beside one of its months. What is left as a share of the plan
 * shows only when there is a plan to be a share of.
 */
export function BudgetYearSummary({
  year,
  planned,
  spent,
  currency,
  children,
}: {
  year: number;
  planned: number;
  spent: number;
  currency: SupportedCurrencyCodes;
  children?: ReactNode;
}) {
  const t = useTranslations("budgetPage");
  const formatShare = useFormatShare();
  const left = zeroIfUnshown(planned - spent, currency);
  const leftShare = shareOf(left, planned);
  const spentShare = shareOf(spent, planned);

  return (
    <Section
      id="budget-year-heading"
      title={t("year-heading", { year: String(year) })}
      aside={
        leftShare === null || left < 0
          ? null
          : t("share-left", { share: formatShare(leftShare) })
      }
    >
      {spentShare === null ? null : (
        <Progress
          aria-hidden="true"
          value={Math.min(Math.max(spentShare * 100, 0), 100)}
          className="bg-border mb-4 h-3"
          indicatorClassName={left < 0 ? "bg-destructive" : "bg-chart-1"}
        />
      )}
      <dl className="flex flex-wrap gap-x-8 gap-y-4">
        <LeadStat label={t("spent")}>
          <Amount value={spent} currency={currency} />
        </LeadStat>
        <LeadStat label={t("planned")}>
          <Amount value={planned} currency={currency} />
        </LeadStat>
        <LeadStat label={t("left")}>
          <Amount value={left} currency={currency} tone="threshold" />
        </LeadStat>
      </dl>
      {children}
    </Section>
  );
}
