"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import LoanAdjustmentDialog from "@/components/loan/LoanAdjustmentDialog";
import LoanAdjustmentHistory from "@/components/loan/LoanAdjustmentHistory";
import LoanAmortizationPreview from "@/components/loan/LoanAmortizationPreview";
import LoanAssumptionsCard from "@/components/loan/LoanAssumptionsCard";
import LoanDetailHeader from "@/components/loan/LoanDetailHeader";
import LoanFormDrawer from "@/components/loan/LoanFormDrawer";
import LoanPayoffSection from "@/components/loan/LoanPayoffSection";
import LoanRateHistory from "@/components/loan/LoanRateHistory";
import LoanRepaymentsTable from "@/components/loan/LoanRepaymentsTable";
import ReopenLoanDialog from "@/components/loan/ReopenLoanDialog";
import RepaymentCandidateDrawer from "@/components/loan/RepaymentCandidateDrawer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { RowsSkeleton, SectionRow } from "@/components/ui/RuledSection";
import { useRouter } from "@/i18n/navigation";
import type { LoanAdjustment, LoanRepayment } from "@/lib/api/loan/types";
import useDeleteLoanRepayment from "@/lib/api/loan/useDeleteLoanRepayment";
import useLoan from "@/lib/api/loan/useLoan";
import useLoanProjection from "@/lib/api/loan/useLoanProjection";
import useLoanRepayments from "@/lib/api/loan/useLoanRepayments";
import { loanSummary } from "@/lib/loans/loan-summary";

export default function LoanDetailClient({ loanId }: { loanId: string }) {
  const t = useTranslations("loans");
  const router = useRouter();
  const [candidatesOpen, setCandidatesOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [editingAdjustment, setEditingAdjustment] =
    useState<LoanAdjustment | null>(null);
  const [editingRepayment, setEditingRepayment] =
    useState<LoanRepayment | null>(null);
  const deleteMutation = useDeleteLoanRepayment();
  // The route's id as the number every loan query and mutation keys by.
  const loanKey = Number(loanId);
  const {
    data: loanData,
    isLoading: loanLoading,
    isError: loanError,
  } = useLoan(loanKey);
  const repaymentsQuery = useLoanRepayments(loanKey);
  const loan = loanData?.loan;
  const repayments = repaymentsQuery.data?.repayments ?? [];

  // The contract payment alone, whatever extra the payoff section tries out.
  const { data: projectionData, isFetched: projectionRead } =
    useLoanProjection(loanKey, { extra: 0 });
  const projection =
    projectionData?.projection ?? (projectionRead ? "unavailable" : "loading");
  const summary = useMemo(
    () => (loan ? loanSummary(loan, projection) : null),
    [loan, projection],
  );

  if (loanLoading)
    return (
      <div className="flex flex-col gap-8">
        <p role="status" className="sr-only">
          {t("detail.loading")}
        </p>
        <PageLeadSkeleton withAside={false} />
        <RowsSkeleton />
      </div>
    );
  if (loanError || !loan || !summary)
    return (
      <Card>
        <CardContent className="p-6">
          <div className="space-y-3">
            <h1 className="text-lg font-semibold">
              {t("detail.errors.loadFailed")}
            </h1>
            <p className="text-muted-foreground text-sm">
              {t("detail.errors.loadFailedBody")}
            </p>
            <Button variant="secondary" onClick={() => router.push("/loans")}>
              <ArrowLeft className="icon-control" />
              {t("detail.actions.back")}
            </Button>
          </div>
        </CardContent>
      </Card>
    );

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
        <LoanDetailHeader
          loan={loan}
          summary={summary}
          onLinkRepayments={() => setCandidatesOpen(true)}
          onEdit={() => setEditOpen(true)}
          onReopen={() => setReopenOpen(true)}
        />
      {/* The repayments ledger takes the full width: eight columns do not
          fit beside the assumptions without cutting the last one off. */}
      <LoanRepaymentsTable
        loan={loan}
        repayments={repayments}
        loading={repaymentsQuery.isLoading}
        error={repaymentsQuery.error}
        onRetry={() => void repaymentsQuery.refetch()}
        onEditRepayment={(repayment) => {
          setEditingRepayment(repayment);
          setCandidatesOpen(true);
        }}
        onRemoveRepayment={async (repayment) => {
          if (!window.confirm(t("detail.repayments.removeConfirm"))) return;
          await deleteMutation.mutateAsync({
            loanId: loan.loanKey,
            repaymentLinkId: repayment.loanRepaymentLinkKey,
          });
        }}
      />
      <SectionRow>
        <LoanAdjustmentHistory
          loan={loan}
          onAdd={() => {
            setEditingAdjustment(null);
            setAdjustOpen(true);
          }}
          onEdit={(adjustment) => {
            setEditingAdjustment(adjustment);
            setAdjustOpen(true);
          }}
        />
        <LoanAssumptionsCard loan={loan} />
      </SectionRow>
      {/* Rate changes reshape the schedule below; a fixed loan has none. */}
      {loan.rateType === "VARIABLE" ? <LoanRateHistory loan={loan} /> : null}
      <LoanPayoffSection loan={loan} />
      <LoanAmortizationPreview loan={loan} />
      <RepaymentCandidateDrawer
        loan={loan}
        open={candidatesOpen}
        onOpenChange={(open) => {
          setCandidatesOpen(open);
          if (!open) setEditingRepayment(null);
        }}
        initialRepayment={editingRepayment}
      />
      <LoanFormDrawer open={editOpen} onOpenChange={setEditOpen} loan={loan} />
      <ReopenLoanDialog
        loan={loan}
        open={reopenOpen}
        onOpenChange={setReopenOpen}
      />
      <LoanAdjustmentDialog
        open={adjustOpen}
        onOpenChange={setAdjustOpen}
        loan={loan}
        adjustment={editingAdjustment}
      />
    </div>
  );
}
