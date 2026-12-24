"use client";

import {
  ArrowLeft,
  HandCoins,
  MoreHorizontal,
  Pencil,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Amount } from "@/components/ui/Amount";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CategoryTile } from "@/components/ui/CategoryTile";
import DataLoadError from "@/components/ui/DataLoadError";
import { DateBlock } from "@/components/ui/DateBlock";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link } from "@/components/ui/Link";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { PageHeaderSkeleton } from "@/components/ui/PageSkeleton";
import {
  RowsSkeleton,
  Section,
  SectionRow,
} from "@/components/ui/RuledSection";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { useRouter } from "@/i18n/navigation";
import useCategories from "@/lib/api/category/useCategories";
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import type {
  ExpenseGroup,
  GroupSettlement,
} from "@/lib/api/expense-group/types";
import {
  useDeleteExpenseGroup,
  useDeleteSettlement,
  useExpenseGroup,
  useExpenseGroupBalances,
  useExpenseGroupExpenses,
  useExpenseGroupSettlements,
  useUpdateExpenseGroup,
} from "@/lib/api/expense-group/useExpenseGroups";
import {
  balanceStatus,
  everyoneSettled,
  memberName,
  paymentPerspective,
} from "@/lib/expense-group/expense-group";
import { useIsHouseholdViewer } from "@/lib/household/useIsHouseholdViewer";
import { parseDateInputValue } from "@/lib/loans/calendar-day";
import { getSelectableCategories } from "@/lib/utils/categories";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

import { ChooseGroupExpenseDialog } from "./ChooseGroupExpenseDialog";
import { EditExpenseGroupForm } from "./EditExpenseGroupForm";
import { GroupMembersSection, useMemberLabel } from "./GroupMembersSection";
import {
  RecordSettlementForm,
  type SettlementPrefill,
} from "./RecordSettlementForm";
import { useGroupErrorToast } from "./shared";
import { YourPositionLead } from "./YourPositionLead";

/** Each person's balance per currency, and the payments that would clear them. */
function BalancesSection({
  group,
  readOnly,
  onRecord,
}: {
  group: ExpenseGroup;
  readOnly: boolean;
  onRecord: (prefill: SettlementPrefill) => void;
}) {
  const t = useTranslations("expenseGroups.balances");
  const label = useMemberLabel();
  const query = useExpenseGroupBalances(group.expenseGroupKey);
  const currencies = query.data?.currencies ?? [];
  const member = (key: number) =>
    group.members.find((m) => m.expenseGroupMemberKey === key);
  const name = (key: number) => {
    const found = member(key);
    return found ? label(found) : memberName(group.members, key);
  };

  return (
    <Section id="group-balances" title={t("title")} busy={query.isPending}>
      {query.isPending ? (
        <RowsSkeleton rows={3} />
      ) : query.isError ? (
        <DataLoadError onRetry={() => void query.refetch()} />
      ) : currencies.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("empty")}</p>
      ) : (
        <div className="flex flex-col gap-8">
          {currencies.map((currency) => (
            <div key={currency.currencyCode}>
              {currencies.length > 1 ? (
                <p className="text-muted-foreground mb-2 text-sm">
                  {currency.currencyCode}
                </p>
              ) : null}
              <ul className="divide-border divide-y">
                {currency.members.map((balance) => {
                  const status = balanceStatus(
                    balance.balance,
                    currency.currencyCode,
                  );
                  return (
                    <li
                      key={balance.memberKey}
                      className="flex items-center justify-between gap-3 py-3 text-sm first:pt-0"
                    >
                      <span className="truncate font-medium">
                        {name(balance.memberKey)}
                      </span>
                      <span className="flex shrink-0 items-baseline gap-2">
                        <span className="text-muted-foreground text-xs">
                          {t(status)}
                        </span>
                        {status === "settled" ? null : (
                          <Amount
                            value={Math.abs(balance.balance)}
                            currency={currency.currencyCode}
                            className="font-mono"
                          />
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {/* What is left can be too little to pay without everyone being square. */}
              {currency.payments.length > 0 || everyoneSettled(currency) ? (
                <div className="border-border space-y-2 border-t pt-4">
                  <h3 className="text-muted-foreground text-sm">
                    {t("payments")}
                  </h3>
                  {currency.payments.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      {t("payments-empty")}
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {currency.payments.map((payment) => {
                        const from = memberName(
                          group.members,
                          payment.fromMemberKey,
                        );
                        const to = memberName(group.members, payment.toMemberKey);
                        return (
                          <li
                            key={`${payment.fromMemberKey}-${payment.toMemberKey}`}
                            className="flex flex-wrap items-center justify-between gap-2 text-sm"
                          >
                            <span>
                              {t(paymentPerspective(payment, group.members), {
                                from,
                                to,
                              })}
                            </span>
                            <span className="flex items-center gap-2">
                              <Amount
                                value={payment.amount}
                                currency={currency.currencyCode}
                                className="font-mono"
                              />
                              {readOnly ? null : (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="xs"
                                  aria-label={t("record-label", { from, to })}
                                  onClick={() =>
                                    onRecord({
                                      fromMemberKey: payment.fromMemberKey,
                                      toMemberKey: payment.toMemberKey,
                                      amount: payment.amount,
                                      currencyCode: currency.currencyCode,
                                    })
                                  }
                                >
                                  {t("record")}
                                </Button>
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/** The transactions shared in the group: who paid and each person's share. */
function ExpensesSection({ group }: { group: ExpenseGroup }) {
  const t = useTranslations("expenseGroups.expenses");
  const query = useExpenseGroupExpenses(group.expenseGroupKey);
  const expenses = query.data ?? [];
  const categories = getSelectableCategories(
    useCategories().data?.categories ?? [],
  );

  return (
    <Section id="group-expenses" title={t("title")} busy={query.isPending}>
      {query.isPending ? (
        <RowsSkeleton rows={3} />
      ) : query.isError ? (
        <DataLoadError onRetry={() => void query.refetch()} />
      ) : expenses.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("empty")}</p>
      ) : (
        <ul className="divide-border divide-y">
          {expenses.map((expense) => {
            const { transaction } = expense;
            const currency =
              expense.currencyCode ??
              transaction.currencyCode ??
              group.currencyCode;
            return (
              <li
                key={expense.expenseGroupExpenseKey}
                className="flex items-center gap-3 py-3 first:pt-0"
              >
                {transaction.transactionDate ? (
                  <DateBlock
                    date={transactionDisplayDate(transaction.transactionDate)}
                  />
                ) : null}
                <CategoryTile
                  category={categories.find(
                    (category) => category.categoryKey === expense.categoryKey,
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-foreground truncate text-sm font-medium">
                    {transaction.merchantName ?? transaction.description ?? "—"}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">
                    {[
                      t("paid-by", {
                        name: memberName(
                          group.members,
                          expense.paidByMemberKey,
                        ),
                      }),
                      transaction.accountName,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  <ul className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {expense.shares.map((share) => (
                      <li key={share.expenseGroupMemberKey}>
                        {memberName(group.members, share.expenseGroupMemberKey)}{" "}
                        <Amount
                          value={Math.abs(share.amount)}
                          currency={currency}
                          className="font-mono"
                        />
                      </li>
                    ))}
                  </ul>
                </div>
                <Amount
                  value={transaction.settlementAmount}
                  currency={currency}
                  className="shrink-0 font-mono text-sm"
                />
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** Who paid whom back, with the transaction each is linked to. */
function SettlementsSection({
  group,
  readOnly,
}: {
  group: ExpenseGroup;
  readOnly: boolean;
}) {
  const t = useTranslations("expenseGroups.settlements");
  const tRoot = useTranslations();
  const notifyError = useGroupErrorToast();
  const query = useExpenseGroupSettlements(group.expenseGroupKey);
  const remove = useDeleteSettlement(group.expenseGroupKey);
  const [removing, setRemoving] = useState<GroupSettlement | null>(null);
  const settlements = query.data ?? [];

  const onDelete = async (settlement: GroupSettlement) => {
    try {
      await remove.mutateAsync(settlement);
    } catch (error) {
      notifyError(error);
      return;
    } finally {
      setRemoving(null);
    }
    toast.success(t("deleted"));
  };

  const names = (settlement: GroupSettlement) => ({
    from: memberName(group.members, settlement.fromMemberKey),
    to: memberName(group.members, settlement.toMemberKey),
  });

  return (
    <Section id="group-settlements" title={t("title")} busy={query.isPending}>
      {query.isPending ? (
        <RowsSkeleton rows={2} />
      ) : query.isError ? (
        <DataLoadError onRetry={() => void query.refetch()} />
      ) : settlements.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("empty")}</p>
      ) : (
        <ul className="divide-border divide-y">
          {settlements.map((settlement) => {
            const settledOn = parseDateInputValue(settlement.settledOn);
            const appliedAmount = settlement.appliedAmount ?? settlement.amount;
            const adjusted = appliedAmount !== settlement.amount;
            return (
              <li
                key={settlement.expenseGroupSettlementKey}
                className="flex items-center gap-3 py-3 text-sm first:pt-0"
              >
                {settledOn ? <DateBlock date={settledOn} /> : null}
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block font-medium">
                    {t(adjusted ? "adjusted-line" : "line", names(settlement))}
                  </span>
                  {adjusted ? (
                    <span className="text-muted-foreground block text-xs">
                      {t("recorded")}{" "}
                      <Amount
                        value={settlement.amount}
                        currency={settlement.currencyCode}
                      />
                    </span>
                  ) : null}
                  {settlement.notes ? (
                    <span className="text-muted-foreground block text-xs">
                      {settlement.notes}
                    </span>
                  ) : null}
                  {settlement.isLinked ? (
                    settlement.transaction ? (
                      <span className="text-muted-foreground block text-xs">
                        {t("linked")}
                        {": "}
                        {settlement.transaction.merchantName ??
                          settlement.transaction.description ??
                          "—"}
                      </span>
                    ) : (
                      <span className="text-muted-foreground block text-xs">
                        {t("linked-hidden")}
                      </span>
                    )
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Amount
                    value={appliedAmount}
                    currency={settlement.currencyCode}
                    className="font-mono"
                  />
                  {readOnly ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label={t("delete-label", names(settlement))}
                      disabled={remove.isPending}
                      onClick={() => setRemoving(settlement)}
                    >
                      {t("delete")}
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing ? t("delete-label", names(removing)) : null}
            </AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tRoot("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                if (removing) void onDelete(removing);
              }}
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

/**
 * One group: balances and suggested payments, shared expenses, settlements and people. Writers
 * can record a settlement, edit the group's name and currency, archive and delete it; a
 * household viewer gets none of those actions.
 */
export function ExpenseGroupDetail({ groupId }: { groupId: number }) {
  const t = useTranslations("expenseGroups");
  const tRoot = useTranslations();
  const router = useRouter();
  const readOnly = useIsHouseholdViewer();
  const notifyError = useGroupErrorToast();
  const query = useExpenseGroup(groupId);
  const update = useUpdateExpenseGroup(groupId);
  const remove = useDeleteExpenseGroup(groupId);
  const [recording, setRecording] = useState<{
    prefill: SettlementPrefill | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<"confirm" | "not-empty" | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [choosingExpense, setChoosingExpense] = useState(false);

  const back = (
    <Link
      href="/groups"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t("detail.back")}
    </Link>
  );

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-8">
        <PageHeaderSkeleton />
        <PageLeadSkeleton withAside={false} />
        <RowsSkeleton rows={4} />
      </div>
    );
  }
  if (query.isError) {
    const notFound = getApiErrorCode(query.error) === API_ERROR_CODE.NOT_FOUND;
    return (
      <div className="flex flex-col gap-4">
        {back}
        {notFound ? (
          <p className="text-muted-foreground text-sm">
            {t("detail.not-found")}
          </p>
        ) : (
          <DataLoadError onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }

  const group = query.data;

  const setArchived = async (archived: boolean) => {
    try {
      await update.mutateAsync({ archived });
    } catch (error) {
      notifyError(error);
      return;
    } finally {
      setDeleting(null);
    }
    toast.success(archived ? t("detail.archived") : t("detail.unarchived"));
  };

  const onDelete = async () => {
    try {
      await remove.mutateAsync();
    } catch (error) {
      if (getApiErrorCode(error) === API_ERROR_CODE.EXPENSE_GROUP_NOT_EMPTY) {
        setDeleting("not-empty");
        return;
      }
      setDeleting(null);
      notifyError(error);
      return;
    }
    toast.success(t("detail.deleted"));
    router.push("/groups");
  };

  const actions = readOnly ? null : (
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      <ToolbarAction
        variant="outline"
        label={t("edit.action")}
        icon={<Pencil className="size-4" aria-hidden />}
        onClick={() => setEditing(true)}
      />
      <ToolbarAction
        variant="outline"
        label={t("settlement.action")}
        icon={<HandCoins className="size-4" aria-hidden />}
        onClick={() => setRecording({ prefill: null })}
      />
      {!group.archived ? (
        <ToolbarAction
          label={t("chooseExpense.action")}
          icon={<Plus className="size-4" aria-hidden />}
          onClick={() => setChoosingExpense(true)}
        />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-11 sm:size-10"
            aria-label={tRoot("open-menu")}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={update.isPending}
            onSelect={() => void setArchived(!group.archived)}
          >
            {group.archived ? t("detail.unarchive") : t("detail.archive")}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive-text"
            onSelect={() => setDeleting("confirm")}
          >
            {t("detail.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          {back}
          <header className="flex min-h-11 items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="text-foreground truncate text-base font-medium">
                {group.name}
              </h1>
              {group.archived ? (
                <Badge variant="muted" className="shrink-0 font-normal">
                  {t("archived-badge")}
                </Badge>
              ) : null}
            </div>
            {actions}
          </header>
          {group.archived ? (
            <p className="text-muted-foreground max-w-prose text-sm">
              {t("detail.archived-notice")}
            </p>
          ) : null}
        </div>
        <YourPositionLead groups={[group]} />
      </div>

      {choosingExpense ? (
        <ChooseGroupExpenseDialog
          group={group}
          onClose={() => setChoosingExpense(false)}
        />
      ) : null}
      <SectionRow>
        <BalancesSection
          group={group}
          readOnly={readOnly}
          onRecord={(prefill) => setRecording({ prefill })}
        />
        <GroupMembersSection group={group} readOnly={readOnly} />
      </SectionRow>
      <SectionRow>
        <ExpensesSection group={group} />
        <SettlementsSection group={group} readOnly={readOnly} />
      </SectionRow>

      <DrawerDialog
        open={recording !== null}
        onOpenChange={(open) => {
          if (!open) setRecording(null);
        }}
        title={t("settlement.title")}
        description={t("settlement.description")}
      >
        {recording ? (
          <RecordSettlementForm
            group={group}
            prefill={recording.prefill}
            onDone={() => setRecording(null)}
            onCancel={() => setRecording(null)}
          />
        ) : null}
      </DrawerDialog>

      <DrawerDialog
        open={editing}
        onOpenChange={setEditing}
        title={t("edit.title")}
        description={t("edit.description")}
      >
        {editing ? (
          <EditExpenseGroupForm
            group={group}
            onDone={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        ) : null}
      </DrawerDialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleting === "not-empty"
                ? t("detail.not-empty-title")
                : t("detail.delete-title", { name: group.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleting === "not-empty"
                ? t("detail.not-empty-description")
                : t("detail.delete-description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tRoot("cancel")}</AlertDialogCancel>
            {deleting === "not-empty" ? (
              group.archived ? null : (
                <AlertDialogAction
                  onClick={(event) => {
                    event.preventDefault();
                    void setArchived(true);
                  }}
                >
                  {t("detail.archive-instead")}
                </AlertDialogAction>
              )
            ) : (
              <AlertDialogAction
                onClick={(event) => {
                  event.preventDefault();
                  void onDelete();
                }}
              >
                {t("detail.delete")}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
