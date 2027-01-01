"use client";
import { Link2, Pencil, RotateCcw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { WritersOnly } from "@/components/household/WritersOnly";
import { PageActionsMenu } from "@/components/layout/PageActionsMenu";
import { Amount } from "@/components/ui/Amount";
import { Badge } from "@/components/ui/badge";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { LeadStat } from "@/components/ui/PageLead";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import type { LoanDetail } from "@/lib/api/loan/types";
import { parseDateInputValue } from "@/lib/loans/calendar-day";
import { LOAN_STATUS_LABEL_KEY } from "@/lib/loans/loan-labels";
import type { LoanSummary } from "@/lib/loans/loan-summary";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

/**
 * DESIGN.md § 9 — the loans detail route was the last one still carrying a
 * bespoke header.
 *
 * It titled the page with the loan's name and left the figure a person opened
 * the page to see — the outstanding principal — in a card below, third on the
 * page and boxed on its own. That is the exact pattern `ObjectHeader` exists to
 * remove: one header that says where you came from, what this is, its status,
 * and its key figure.
 *
 * The name stays the title rather than the amount taking its place. A loan you
 * reached by clicking "Car loan" has a name, and replacing it with a figure
 * would lose the thing confirming you are on the right page.
 *
 * A closed or paid-off loan takes no repayment, so reopening it takes the place
 * of linking one.
 */
export default function LoanDetailHeader({
  loan,
  summary,
  onLinkRepayments,
  onEdit,
  onReopen,
}: {
  loan: LoanDetail;
  /** The loan's terms and progress, computed once by the page. */
  summary: LoanSummary;
  onLinkRepayments: () => void;
  onEdit: () => void;
  onReopen: () => void;
}) {
  const t = useTranslations("loans");
  const formatPercentage = useFormatPercentage();
  const formatShortDate = useFormatShortDate();
  const nextPayment = parseDateInputValue(loan.nextPaymentDate ?? undefined);
  const { paymentBelowInterest, payoffBeyondContractMonths, remainingTerm } =
    summary;

  return (
    <ObjectHeader
      backHref="/loans"
      backLabel={t("detail.actions.back")}
      title={loan.name}
      badges={
        loan.status === "ACTIVE" ? null : (
          <Badge variant="muted">
            {t(`statuses.${LOAN_STATUS_LABEL_KEY[loan.status]}`)}
          </Badge>
        )
      }
      subtitle={loan.providerName ?? t("detail.providerUnavailable")}
      value={summary.outstanding}
      currency={loan.currency.code}
      valueLabel={t("summary.outstandingPrincipal")}
      status={
        nextPayment
          ? {
              label: `${t("table.nextPayment")} ${formatShortDate(nextPayment)}`,
            }
          : undefined
      }
      stats={
        <>
          <LeadStat
            label={t("summary.regularPayment")}
            detail={
              summary.payment !== null && loan.paymentFrequency
                ? t(`summary.frequency.${loan.paymentFrequency}`)
                : null
            }
          >
            <Amount value={summary.payment} currency={loan.currency.code} />
          </LeadStat>
          <LeadStat
            label={t("summary.annualRate")}
            detail={
              summary.rate !== null && loan.rateType
                ? t(`summary.rateType.${loan.rateType}`)
                : null
            }
          >
            {summary.rate !== null
              ? formatPercentage(summary.rate / 10000, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              : t("detail.na")}
          </LeadStat>
          <LeadStat
            label={t(
              remainingTerm?.basis === "estimate"
                ? "summary.remainingTermEstimated"
                : "summary.remainingTerm",
            )}
          >
            {/* A count with its unit in words: the body face. */}
            <span className="font-sans tabular-nums">
              {remainingTerm
                ? t("detail.payoff.monthCount", { count: remainingTerm.months })
                : t("detail.na")}
            </span>
          </LeadStat>
        </>
      }
      statsNote={
        // Why the payoff date below is later than the term above, or never comes.
        payoffBeyondContractMonths !== null ? (
          <PaymentWarning testId="loan-payoff-beyond-contract">
            {t("summary.payoffBeyondContract", {
              count: payoffBeyondContractMonths,
            })}
          </PaymentWarning>
        ) : paymentBelowInterest ? (
          <PaymentWarning testId="loan-payment-below-interest">
            {t("summary.paymentBelowInterest")}
          </PaymentWarning>
        ) : null
      }
      aside={
        <LeadProgress
          value={summary.progress}
          start={t("summary.progressLabel", {
            value: Math.round(summary.progress),
          })}
        />
      }
      actions={
        <WritersOnly>
          <PageActionsMenu
            actions={[
              { icon: Pencil, label: t("actions.edit"), onSelect: onEdit },
            ]}
          />
          {loan.status === "ACTIVE" ? (
            <ToolbarAction
              icon={<Link2 aria-hidden />}
              label={t("actions.linkRepayment")}
              onClick={onLinkRepayments}
            />
          ) : (
            <ToolbarAction
              icon={<RotateCcw aria-hidden />}
              label={t("actions.reopen")}
              onClick={onReopen}
            />
          )}
        </WritersOnly>
      }
    />
  );
}

function PaymentWarning({
  children,
  testId,
}: {
  children: ReactNode;
  testId: string;
}) {
  return (
    <p
      data-testid={testId}
      className="text-warning-text mt-2 flex max-w-prose items-start gap-2 text-sm"
    >
      <TriangleAlert className="icon-meta mt-0.5 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}
