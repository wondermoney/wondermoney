"use client";

import {
  Link2,
  Link2Off,
  Pencil,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { DateBlock } from "@/components/ui/DateBlock";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { LeadStat } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
import type { Category } from "@/lib/api/category/useCategories";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import type {
  Installment,
  InstallmentPlanDetail as InstallmentPlanDetailData,
} from "@/lib/api/installment-plans/types";
import {
  installmentLinkError,
  useDeleteInstallmentPlan,
  useUnlinkInstallment,
} from "@/lib/api/installment-plans/useInstallmentPlanMutations";
import { calendarDay } from "@/lib/manual-assets/asset-view";
import { cn } from "@/lib/utils";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import InstallmentLinkDialog from "./InstallmentLinkDialog";
import InstallmentPlanFormDialog from "./InstallmentPlanFormDialog";
import { useFormatPlanDay } from "./useFormatPlanDay";

/**
 * One installment plan: what it costs, what is paid and what is still to come, and its
 * schedule. Paid rows show what the card posted; upcoming rows are projections, drawn
 * muted because they are not transactions.
 */
export default function InstallmentPlanDetail({
  plan,
  categories,
  onDeleted,
  readOnly = false,
}: {
  plan: InstallmentPlanDetailData;
  categories: Category[];
  onDeleted?: () => void;
  /** The card was shared to view only: the plan shows, nothing on it changes. */
  readOnly?: boolean;
}) {
  const t = useTranslations();
  const formatPlanDay = useFormatPlanDay();
  const deletePlan = useDeleteInstallmentPlan();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const unlink = useUnlinkInstallment();
  const [linkTarget, setLinkTarget] = useState<Installment | null>(null);
  const [unlinkTarget, setUnlinkTarget] = useState<Installment | null>(null);

  const onDelete = async () => {
    try {
      await deletePlan.mutateAsync(plan.installmentPlanKey);
      toast.success(t("installments.deleted"));
      setDeleteOpen(false);
      onDeleted?.();
    } catch (error) {
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(t("installments.delete-failed"), { duration: 9000 });
    }
  };

  const onUnlink = async () => {
    if (!unlinkTarget) return;
    try {
      await unlink.mutateAsync({
        installmentPlanKey: plan.installmentPlanKey,
        installmentNumber: unlinkTarget.installmentNumber,
      });
      toast.success(t("installments.unlinked"));
      setUnlinkTarget(null);
    } catch (error) {
      const reason = installmentLinkError(error);
      if (reason === "demo") {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(
        t(
          reason === "not-found"
            ? "installments.link-errors.not-found"
            : "installments.link-errors.unlink-failed",
        ),
        { duration: 9000 },
      );
    }
  };

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <ObjectHeader
        backHref={`/accounts/${plan.accountKey}`}
        backLabel={plan.accountName ?? t("unknown")}
        title={plan.description}
        subtitle={t("installments.purchased-on", {
          date: formatPlanDay(plan.purchaseDate, { alwaysShowYear: true }),
        })}
        value={plan.remainingAmount}
        currency={plan.currency}
        valueLabel={t("installments.remaining")}
        note={
          plan.unmatchedCount > 0 ? (
            <p className="text-warning-text text-sm">
              {t("installments.unmatched-note", { count: plan.unmatchedCount })}
            </p>
          ) : null
        }
        stats={
          <>
            <PlanStat
              label={t("installments.total")}
              amount={plan.totalAmount}
              currency={plan.currency}
              helper={t("installments.count-of", {
                count: plan.installmentCount,
              })}
            />
            <PlanStat
              label={t("installments.paid")}
              amount={plan.paidAmount}
              currency={plan.currency}
              helper={t("installments.count-of", { count: plan.paidCount })}
            />
            <PlanStat
              label={t("installments.next-installment")}
              amount={plan.nextInstallment?.amount ?? null}
              currency={plan.currency}
              helper={
                plan.nextInstallment
                  ? `${formatPlanDay(plan.nextInstallment.scheduledDate)}, ${plan.nextInstallment.installmentNumber}/${plan.installmentCount}`
                  : t("installments.plan-finished")
              }
            />
          </>
        }
        aside={
          <LeadProgress
            value={
              plan.installmentCount > 0
                ? (plan.paidCount / plan.installmentCount) * 100
                : 0
            }
            end={t("installments.remaining-count", {
              count: plan.remainingCount,
            })}
            start={t("installments.plan-progress", {
              paid: plan.paidCount,
              count: plan.installmentCount,
            })}
          />
        }
        actions={
          readOnly ? undefined : (
            <>
              <Button variant="secondary" onClick={() => setEditOpen(true)}>
                <Pencil className="size-4" aria-hidden="true" />
                {t("installments.edit")}
              </Button>
              <Button
                variant="ghost"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {t("installments.delete")}
              </Button>
            </>
          )
        }
      />

      <Section
        id="installment-schedule-heading"
        title={t("installments.schedule")}
      >
        <ol className="border-border divide-border divide-y border-y">
          {plan.installments.map((installment) => (
            <InstallmentRow
              key={installment.installmentNumber}
              installment={installment}
              installmentCount={plan.installmentCount}
              currency={plan.currency}
              readOnly={readOnly}
              onLink={() => setLinkTarget(installment)}
              onUnlink={() => setUnlinkTarget(installment)}
            />
          ))}
        </ol>
        <p className="text-muted-foreground mt-3 text-xs">
          {t("installments.projections-note")}
        </p>
      </Section>

      <InstallmentPlanFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        mode={{ kind: "edit", plan }}
        categories={categories}
      />

      <InstallmentLinkDialog
        plan={plan}
        installment={linkTarget}
        onOpenChange={(open) => {
          if (!open) setLinkTarget(null);
        }}
      />

      <AlertDialog
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open && !unlink.isPending) setUnlinkTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {unlinkTarget
                ? t("installments.unlink-title", {
                    number: unlinkTarget.installmentNumber,
                    count: plan.installmentCount,
                  })
                : null}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("installments.unlink-description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={unlink.isPending}>
              {t("cancel")}
            </AlertDialogCancel>
            <Button
              variant="destructive"
              loading={unlink.isPending}
              disabled={unlink.isPending}
              onClick={() => void onUnlink()}
            >
              {t("installments.unlink-action")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("installments.delete-title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("installments.delete-description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePlan.isPending}>
              {t("cancel")}
            </AlertDialogCancel>
            <Button
              variant="destructive"
              loading={deletePlan.isPending}
              disabled={deletePlan.isPending}
              onClick={() => void onDelete()}
            >
              {t("installments.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** One supporting figure of the plan, with how many installments it covers. */
function PlanStat({
  label,
  amount,
  currency,
  helper,
}: {
  label: string;
  amount: number | null;
  currency: string;
  helper: string;
}) {
  return (
    <LeadStat label={label}>
      <Amount value={amount} currency={currency} />
      <span className="text-muted-foreground block font-sans text-xs">
        {helper}
      </span>
    </LeadStat>
  );
}

function InstallmentRow({
  installment,
  installmentCount,
  currency,
  readOnly,
  onLink,
  onUnlink,
}: {
  installment: Installment;
  installmentCount: number;
  currency: string;
  readOnly: boolean;
  onLink: () => void;
  onUnlink: () => void;
}) {
  const t = useTranslations();
  const formatPlanDay = useFormatPlanDay();
  const formatCurrency = useFormatCurrency();
  const projected = installment.status === "upcoming";
  const numbers = {
    number: installment.installmentNumber,
    count: installmentCount,
  };

  return (
    <li
      data-status={installment.status}
      className="flex flex-wrap items-center justify-between gap-3 py-3"
    >
      <div className="flex min-w-0 items-center gap-4">
        <DateBlock
          date={calendarDay(installment.scheduledDate)}
          withYear
          className={projected ? "text-muted-foreground" : undefined}
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-foreground text-sm font-medium">
            {t("installments.badge-label", numbers)}
          </span>
          {installment.dueDate ? (
            <span className="text-muted-foreground text-xs">
              {t("installments.statement-due")}{" "}
              {formatPlanDay(installment.dueDate, { alwaysShowYear: true })}
            </span>
          ) : null}
          {installment.status === "paid" &&
          installment.postedAmount !== null &&
          installment.postedDate ? (
            <span className="text-muted-foreground text-xs">
              {t("installments.posted", {
                amount: formatCurrency(installment.postedAmount, currency),
                date: formatPlanDay(installment.postedDate),
              })}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 max-sm:w-full max-sm:pl-19">
        <span
          className={cn(
            "text-xs",
            installment.status === "unmatched"
              ? "text-warning-text"
              : "text-muted-foreground",
          )}
        >
          {t(`installments.status-${installment.status}`)}
        </span>
        <Amount
          value={installment.amount}
          currency={currency}
          className={cn(
            "font-mono text-sm",
            projected ? "text-muted-foreground" : "text-foreground",
          )}
        />
        {readOnly ? null : installment.status === "paid" ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onUnlink}
            aria-label={t("installments.unlink-action-label", numbers)}
          >
            <Link2Off className="size-4" aria-hidden="true" />
            {t("installments.unlink-action")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={onLink}
            aria-label={t("installments.link-action-label", numbers)}
          >
            <Link2 className="size-4" aria-hidden="true" />
            {t("installments.link-action")}
          </Button>
        )}
      </div>
    </li>
  );
}
