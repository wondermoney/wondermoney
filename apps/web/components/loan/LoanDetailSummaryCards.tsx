"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { LeadStat } from "@/components/ui/PageLead";
import type { LoanDetail } from "@/lib/api/loan/types";
import type { LoanSummary } from "@/lib/loans/loan-summary";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

/**
 * The loan's terms and how much of it is repaid. Outstanding principal is not
 * here: it is the loan's figure and sits in the header with its name.
 */
export default function LoanDetailSummaryCards({
  loan,
  summary,
}: {
  loan: LoanDetail;
  summary: LoanSummary;
}) {
  const t = useTranslations("loans");
  const formatPercentage = useFormatPercentage();

  return (
    <div className="grid items-end gap-8 lg:grid-cols-2 lg:gap-16">
      <dl className="flex flex-wrap gap-x-8 gap-y-4">
        <LeadStat label={t("summary.regularPayment")}>
          <Amount value={summary.payment} currency={loan.currency.code} />
        </LeadStat>
        <LeadStat label={t("summary.annualRate")}>
          {summary.rate !== null
            ? formatPercentage(summary.rate / 10000, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })
            : t("detail.na")}
        </LeadStat>
        <LeadStat label={t("summary.remainingTerm")}>
          {/* A count with its unit in words: the body face. */}
          <span className="font-sans tabular-nums">
            {summary.remaining !== null
              ? t("detail.months", { count: summary.remaining })
              : t("detail.na")}
          </span>
        </LeadStat>
      </dl>
      <LeadProgress
        value={summary.progress}
        start={t("summary.progressLabel", {
          value: Math.round(summary.progress),
        })}
      />
    </div>
  );
}
