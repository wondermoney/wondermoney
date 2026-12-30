"use client";
import { Link2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { LoanRepaymentCandidate } from "@/lib/api/loan/types";
import { formatShortDateForLocale } from "@/lib/utils/formatDate";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

/** Why the API suggests a payment (`services/loan/loan-repayment-matching.service.ts`). */
const REPAYMENT_REASONS = [
  "amount_match",
  "amount_mismatch",
  "merchant_match",
  "date_match",
  "monthly_pattern",
  "inflow_ineligible",
] as const;

function isRepaymentReason(
  reason: string,
): reason is (typeof REPAYMENT_REASONS)[number] {
  return (REPAYMENT_REASONS as readonly string[]).includes(reason);
}

export default function RepaymentCandidateList({
  candidates,
  loading,
  onSelect,
}: {
  candidates: LoanRepaymentCandidate[];
  loading?: boolean;
  onSelect: (transactionKey: number) => void;
}) {
  const t = useTranslations("loans");
  const locale = useLocale();
  // The API's reason codes, each as a label; a code this version doesn't know is left out rather
  // than shown raw.
  const reasonLabels = (reasons: readonly string[] | undefined) =>
    (reasons ?? []).flatMap((reason) =>
      isRepaymentReason(reason)
        ? [t(`detail.repayments.reasons.${reason}`)]
        : [],
    );
  if (loading)
    return (
      <div className="text-muted-foreground text-sm">{t("detail.loading")}</div>
    );
  if (!candidates.length)
    return (
      <Card>
        <CardContent className="text-muted-foreground p-4 text-sm">
          {t("detail.repayments.noCandidates")}
        </CardContent>
      </Card>
    );
  return (
    <div className="space-y-3">
      {candidates.map((candidate) => (
        <Card key={candidate.transaction.transactionKey}>
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="space-y-1">
              <div className="font-medium">
                {candidate.transaction.description ??
                  candidate.transaction.merchantName ??
                  t("detail.na")}
              </div>
              <div className="text-muted-foreground text-sm">
                {candidate.transaction.accountName ??
                  t("detail.unavailableAccount")}
              </div>
              <div className="text-muted-foreground text-sm">
                {candidate.transaction.transactionDate
                  ? formatShortDateForLocale(
                      transactionDisplayDate(
                        candidate.transaction.transactionDate,
                      ),
                      locale,
                    )
                  : t("detail.na")}
              </div>
              <div className="text-muted-foreground text-xs">
                {t("detail.repayments.candidateConfidence", {
                  value:
                    typeof candidate.confidence === "number"
                      ? t("detail.repayments.confidenceValue", {
                          value: candidate.confidence,
                        })
                      : candidate.confidence === "HIGH" ||
                          candidate.confidence === "MEDIUM" ||
                          candidate.confidence === "LOW"
                        ? t(
                            `detail.repayments.confidence.${candidate.confidence}`,
                          )
                        : t("detail.repayments.confidenceUnavailable"),
                })}
              </div>
              <div className="text-muted-foreground text-xs">
                {reasonLabels(candidate.reasons).join(" · ") ||
                  t("detail.repayments.reasonsUnavailable")}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 sm:block sm:text-right">
              <div className="font-mono">
                <Amount
                  value={candidate.amount}
                  currency={candidate.transaction.currencyCode ?? ""}
                />
              </div>
              <Button
                className="sm:mt-2"
                onClick={() => onSelect(candidate.transaction.transactionKey)}
              >
                <Link2 className="size-4" />
                {t("actions.linkRepayment")}
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
