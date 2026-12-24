"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import type { LoanListItem, LoanOverview } from "@/lib/api/loan/types";
import { loansProgress } from "@/lib/loans/loans-progress";

/**
 * How the loans page opens: what is still owed, what leaves each month, and
 * how much of what was borrowed is repaid. The totals are the API's, in the
 * currency its response names; never the first loan's.
 */
export default function LoansLead({
  overview,
  loans,
}: {
  overview: LoanOverview;
  loans: LoanListItem[];
}) {
  const t = useTranslations("loans.summary");
  // `null` when an older API names none: plain figures.
  const currency = overview.currency ?? null;
  const progress = loansProgress(loans, currency);
  const unconverted = overview.unconvertedLoanCount ?? 0;

  return (
    <PageLead
      figure={
        <LeadFigure
          value={
            overview.totalOutstandingAmount ?? overview.totalOutstandingDebt
          }
          currency={currency}
        />
      }
      stats={
        <>
          <LeadStat label={t("monthlyRepayment")}>
            <Amount
              value={overview.monthlyRepaymentTotal}
              currency={currency}
            />
          </LeadStat>
          <LeadStat label={t("interestAndFeesThisMonth")}>
            <Amount
              value={overview.interestFeesThisMonth}
              currency={currency}
            />
          </LeadStat>
          {overview.repaymentsNeedingReviewCount > 0 ? (
            <LeadStat label={t("repaymentsNeedingReview")}>
              {overview.repaymentsNeedingReviewCount}
            </LeadStat>
          ) : null}
        </>
      }
      aside={
        progress ? (
          <LeadProgress
            value={progress.percent}
            start={t("progressLabel", {
              value: Math.round(progress.percent),
            })}
            end={t.rich("repaidOf", {
              repaid: () => (
                <Amount
                  value={progress.repaid}
                  currency={currency}
                  className="text-foreground font-mono"
                />
              ),
              borrowed: () => (
                <Amount
                  value={progress.borrowed}
                  currency={currency}
                  className="font-mono"
                />
              ),
            })}
          />
        ) : null
      }
    >
      <p className="text-muted-foreground text-sm">{t("totalOutstanding")}</p>
      {/* A partial total never reads as a whole one. */}
      {unconverted > 0 ? (
        <p role="note" className="text-muted-foreground text-sm">
          {t("unconverted", { count: unconverted })}
        </p>
      ) : null}
    </PageLead>
  );
}
