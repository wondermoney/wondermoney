"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { exceedsRepaymentAmountLimit, repaymentComponentsMatchTotal } from "@wondermoney/shared/loan-repayment";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import {
  Form,
  FormContent,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Input } from "@/components/ui/input";
import { API_ERROR_CODE, getApiErrorCode, isDemoReadOnlyError } from "@/lib/api/errors";
import { loanKeys } from "@/lib/api/loan/keys";
import type {
  LoanDetail,
  LoanRepayment,
  LoanRepaymentCandidate,
} from "@/lib/api/loan/types";
import useLinkLoanRepayment from "@/lib/api/loan/useLinkLoanRepayment";
import useUpdateLoanRepayment from "@/lib/api/loan/useUpdateLoanRepayment";
import { formatLocaleNumberInput, zLocaleNumber } from "@/lib/utils/number";

/** Why the API refused a split. The amounts the form knows can be older than the bank's. */
const REFUSALS = new Map<string | undefined, string>([
  [API_ERROR_CODE.BAD_REQUEST, "repayments.splitRefused"],
  [API_ERROR_CODE.LOAN_CLOSED, "loanClosed"],
  [API_ERROR_CODE.LOAN_REPAYMENT_EXCEEDS_TRANSACTION, "repayments.abovePaymentAmount"],
  [API_ERROR_CODE.LOAN_REPAYMENT_NOT_OUTFLOW, "repayments.notOutflow"],
]);

/**
 * Amounts are typed in the reader's locale ("1.234,56" for pt and es); blank or
 * unreadable input is `invalidAmount`, never 0 or another number.
 */
const buildSchema = (
  locale: string,
  invalidAmount: string,
  splitMismatch: string,
  maximumPaymentAmount: number | null | undefined,
  abovePaymentAmount: string,
) => {
  const amount = () =>
    zLocaleNumber(locale, invalidAmount).pipe(
      z.number().min(0, invalidAmount),
    );
  return z
    .object({
      total: zLocaleNumber(locale, invalidAmount).pipe(z.number().positive(invalidAmount)),
      principal: amount(),
      interest: amount(),
      fees: amount(),
    })
    .refine(
      (v) =>
        repaymentComponentsMatchTotal({
          feeAmount: v.fees,
          interestAmount: v.interest,
          principalAmount: v.principal,
          totalPaymentAmount: v.total,
        }),
      { message: splitMismatch, path: ["total"] },
    )
    .refine(
      ({ total }) => maximumPaymentAmount == null || !exceedsRepaymentAmountLimit(total, maximumPaymentAmount),
      { message: abovePaymentAmount, path: ["total"] },
    );
};
type Schema = ReturnType<typeof buildSchema>;
type Props = {
  loan: LoanDetail;
  onDone: () => void;
  onBack: () => void;
} & (
  | { candidate: LoanRepaymentCandidate; existingRepayment?: never }
  | { candidate?: never; existingRepayment: LoanRepayment }
);

export default function RepaymentAllocationForm({
  loan,
  candidate,
  existingRepayment,
  onDone,
  onBack,
}: Props) {
  const t = useTranslations("loans");
  const tCommon = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const link = useLinkLoanRepayment();
  const update = useUpdateLoanRepayment();
  const maximumPaymentAmount = existingRepayment ? existingRepayment.maximumPaymentAmount : candidate.maximumPaymentAmount;
  const schema = useMemo(
    () =>
      buildSchema(
        locale,
        tCommon("invalid-amount"),
        t("detail.repayments.splitMismatch"),
        maximumPaymentAmount,
        t("detail.repayments.abovePaymentAmount"),
      ),
    [locale, maximumPaymentAmount, t, tCommon],
  );
  const defaultValues = useMemo(() => {
    if (candidate?.suggestedAllocation === null) return { fees: 0, interest: 0, principal: "", total: "" };
    const allocation = existingRepayment ??
      candidate.suggestedAllocation ?? {
        feeAmount: 0,
        interestAmount: 0,
        principalAmount: candidate.amount,
        totalPaymentAmount: candidate.amount,
      };
    return {
      total: allocation.totalPaymentAmount,
      principal: allocation.principalAmount,
      interest: allocation.interestAmount,
      fees: allocation.feeAmount,
    };
  }, [candidate, existingRepayment]);
  const form = useForm<z.input<Schema>, undefined, z.output<Schema>>({
    resolver: zodResolver(schema),
    defaultValues,
  });
  const { isDirty } = form.formState;
  const { reset } = form;
  useEffect(() => {
    if (!isDirty) reset(defaultValues);
  }, [defaultValues, isDirty, reset]);
  const submit = async (values: z.output<Schema>) => {
    const payload = {
      totalPaymentAmount: values.total,
      principalAmount: values.principal,
      interestAmount: values.interest,
      feeAmount: values.fees,
    };

    try {
      if (existingRepayment) {
        await update.mutateAsync({
          loanId: loan.loanKey,
          repaymentLinkId: existingRepayment.loanRepaymentLinkKey,
          payload,
        });
      } else {
        await link.mutateAsync({
          loanId: loan.loanKey,
          payload: {
            ...payload,
            transactionKey: candidate.transaction.transactionKey,
          },
        });
      }
      onDone();
    } catch (error) {
      if (isDemoReadOnlyError(error)) {
        toast.error(tCommon("demo-read-only-title"), {
          description: tCommon("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }

      const code = getApiErrorCode(error);
      // Closed since the page loaded: read again, the page offers to reopen it.
      if (code === API_ERROR_CODE.LOAN_CLOSED) {
        void queryClient.invalidateQueries({
          queryKey: loanKeys.detail(loan.loanKey),
        });
      }
      const refusal = REFUSALS.get(code);
      toast.error(
        refusal ? t(`detail.${refusal}`) : tCommon("server-error"),
      );
    }
  };
  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={onBack}>
        {t("detail.actions.back")}
      </Button>
      {candidate?.suggestedAllocation?.needsReview ? (
        <p role="status" className="text-sm font-medium">
          {t("detail.repayments.needsReview")}
        </p>
      ) : null}
      {candidate?.suggestedAllocation === null ? (
        <p role="status" className="text-sm">
          {t("detail.repayments.manualAmount", { currency: loan.currency.code })}
        </p>
      ) : null}
      <Form {...form}>
        <FormContent onSubmit={form.handleSubmit(submit)} className="space-y-4">
          <FormField
            control={form.control}
            name="total"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("detail.repayments.totalPayment")}</FormLabel>
                <FormControl>
                  <Input
                    inputMode="decimal"
                    {...field}
                    value={formatLocaleNumberInput(field.value, locale)}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className="grid grid-cols-3 gap-3">
            <FormField
              control={form.control}
              name="principal"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("detail.repayments.principal")}</FormLabel>
                  <FormControl>
                    <Input
                      inputMode="decimal"
                      {...field}
                      value={formatLocaleNumberInput(field.value, locale)}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="interest"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("detail.repayments.interest")}</FormLabel>
                  <FormControl>
                    <Input
                      inputMode="decimal"
                      {...field}
                      value={formatLocaleNumberInput(field.value, locale)}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="fees"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("detail.repayments.fees")}</FormLabel>
                  <FormControl>
                    <Input
                      inputMode="decimal"
                      {...field}
                      value={formatLocaleNumberInput(field.value, locale)}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <Button type="submit" loading={link.isPending || update.isPending}>
            {t("detail.repayments.saveAllocation")}
          </Button>
        </FormContent>
      </Form>
    </div>
  );
}
