"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";

import DataLoadError from "@/components/ui/DataLoadError";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import type { LoanDetail, LoanRepayment } from "@/lib/api/loan/types";
import useLoanRepaymentCandidates from "@/lib/api/loan/useLoanRepaymentCandidates";

import RepaymentAllocationForm from "./RepaymentAllocationForm";
import RepaymentCandidateList from "./RepaymentCandidateList";

export default function RepaymentCandidateDrawer({
  loan,
  open,
  onOpenChange,
  initialRepayment,
}: {
  loan: LoanDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialRepayment?: LoanRepayment | null;
}) {
  const t = useTranslations("loans");
  const [selectedTransactionKey, setSelectedTransactionKey] = useState<
    number | null
  >(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) setSelectedTransactionKey(null);
  }
  const { data, error, isError, isLoading, refetch } = useLoanRepaymentCandidates(
    loan.loanKey,
    {},
    { enabled: open && !initialRepayment },
  );
  const candidate =
    data?.candidates.find(
      (item) => item.transaction.transactionKey === selectedTransactionKey,
    ) ?? null;
  const selection = initialRepayment
    ? { existingRepayment: initialRepayment }
    : candidate
      ? { candidate }
      : null;
  return (
    <DrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        selection
          ? t("detail.repayments.reviewTitle")
          : t("detail.repayments.candidatesTitle")
      }
      description={
        selection
          ? t("detail.repayments.reviewDescription")
          : t("detail.repayments.candidatesDescription")
      }
      closable
    >
      <div className="space-y-4">
        {selection ? (
          <RepaymentAllocationForm
            key={initialRepayment ? `saved-${initialRepayment.loanRepaymentLinkKey}` : `candidate-${candidate?.transaction.transactionKey}`}
            {...selection}
            loan={loan}
            onDone={() => {
              setSelectedTransactionKey(null);
              onOpenChange(false);
            }}
            onBack={() => {
              setSelectedTransactionKey(null);
              if (initialRepayment) onOpenChange(false);
            }}
          />
        ) : isError && !data ? (
          <DataLoadError error={error} onRetry={() => void refetch()} />
        ) : (
          <RepaymentCandidateList
            candidates={data?.candidates ?? []}
            loading={isLoading}
            onSelect={setSelectedTransactionKey}
          />
        )}
      </div>
    </DrawerDialog>
  );
}
