"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import TransactionActivity from "@/components/account/TransactionActivity";
import { TransactionAttachments } from "@/components/account/TransactionAttachments";
import { TransactionDateField } from "@/components/account/TransactionDateField";
import { TransactionEditRefused } from "@/components/account/TransactionEditRefused";
import { TransactionReimbursementField } from "@/components/account/TransactionReimbursementField";
import { TransactionSpentByField } from "@/components/account/TransactionSpentByField";
import {
  splitSaveErrorKey,
  TransactionSplitField,
  useSplitDraft,
} from "@/components/account/TransactionSplitField";
import { TransactionTransferFields } from "@/components/account/TransactionTransferFields";
import { usePairedEntryChoice } from "@/components/account/usePairedEntryChoice";
import { TransactionExpenseGroupField } from "@/components/expense-group/TransactionExpenseGroupField";
import { ApplyRulesDialog } from "@/components/rules/ApplyRulesDialog";
import { RuleEditorDialog } from "@/components/rules/RuleEditorDialog";
import { TagPicker } from "@/components/tags/TagPicker";
import { Amount } from "@/components/ui/Amount";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Colon } from "@/components/ui/Marks";
import { Switch } from "@/components/ui/switch";
import { accountAccessErrorKey } from "@/lib/account/access-error-messages";
import {
  bankDayOf,
  OWN_DATE_LIMIT_DAYS,
  ownDateRefusal,
} from "@/lib/account/own-date";
import {
  refreshAfterTransactionEdit,
  type TransactionEditSaved,
} from "@/lib/account/transaction-edit-refresh";
import {
  type TransactionEditRefusal,
  transactionEditRefusal,
} from "@/lib/account/transaction-edit-refusal";
import {
  editedAmount,
  effectiveAmount,
} from "@/lib/account/transaction-reimbursement";
import {
  amountToUnits,
  rescaleSplitRequest,
  toSplitRequest,
  unitsToNumber,
} from "@/lib/account/transaction-split";
import {
  buildTransferEdit,
  isTransferType,
  type TransferDestination,
  type TransferEdit,
  transferRefusalKey,
  transferTypeFor,
} from "@/lib/account/transaction-transfer";
import useEditTransaction from "@/lib/api/account/useEditTransaction";
import { Transaction } from "@/lib/api/account/useTransactions";
import { useSetTransactionSplits } from "@/lib/api/account/useTransactionSplits";
import { useTransferPreview } from "@/lib/api/account/useTransferPreview";
import type { Category } from "@/lib/api/category/useCategories";
import {
  API_ERROR_CODE,
  getApiErrorCode,
  isDemoReadOnlyError,
  isHouseholdReadOnlyError,
} from "@/lib/api/errors";
import type { Rule } from "@/lib/api/rule/useRules";
import { useSetTransactionTags } from "@/lib/api/tag/useTags";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import {
  type FundableAmount,
  fundableAmounts,
} from "@/lib/goals/fundable-amounts";
import { formFromTransaction } from "@/lib/rules/rule-draft";
import {
  amountExpressionResult,
  formatLocaleNumberInput,
  parseAmountInput,
  parseLocaleNumber,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "@/lib/utils/number";
import { invalidateTransactions } from "@/lib/utils/queryInvalidation";
import { localCalendarDay } from "@/lib/utils/transaction-date";
import { useMediaQuery } from "@/lib/utils/useMediaQuery";
import { useSavedValue } from "@/lib/utils/useSavedValue";

import { Button } from "../ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../ui/Form";
import { Input } from "../ui/input";
import { Label } from "../ui/Label";
import { AmountExpressionHint } from "../ui/MoneyInput";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "../ui/sheet";
import { Textarea } from "../ui/textarea";

type Props = {
  transaction: Transaction;
  /** For the split lines' category pickers. */
  categories: Category[];
  isOpen: boolean;
  onFundGoal: (request: FundGoalTransactionRequest) => void;
  onOpenChange: (open: boolean) => void;
};

export type FundGoalTransactionRequest = {
  amounts: FundableAmount[];
  transactionKey: number;
};

type FormSchema = {
  updatedAmount: number;
  chargedAmount?: number;
  notes?: string;
  transactionDate?: string;
};

/** What one request changes of the transaction itself. */
type SavedRow = {
  /** Null while it is not known what the account was charged. */
  amount: number | null;
  currency: string;
  date: string | undefined;
  destination: TransferDestination | null;
  transfer: boolean;
};

const sameTags = (one: number[], other: number[]) =>
  one.length === other.length && one.every((key) => other.includes(key));

export function AccountTransactionEditSheet({
  transaction: current,
  categories,
  isOpen,
  onFundGoal,
  onOpenChange,
}: Props) {
  // The fields are about the transaction as it was opened, whatever becomes of it meanwhile.
  const [transaction] = useState(current);
  const t = useTranslations();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const EditSheet = isDesktop ? Sheet : Drawer;
  const EditContent = isDesktop ? SheetContent : DrawerContent;
  const EditHeader = isDesktop ? SheetHeader : DrawerHeader;
  const EditTitle = isDesktop ? SheetTitle : DrawerTitle;
  const EditDescription = isDesktop ? SheetDescription : DrawerDescription;
  const EditFooter = isDesktop ? SheetFooter : DrawerFooter;
  const notifyIfRateLimited = useRateLimitToast();

  const locale = useLocale();
  const rowAmount = effectiveAmount(transaction);
  const rowCurrency = transaction.settlementCurrencyKey.code;
  const accountCurrency = transaction.accountKey.currencyKey.code;
  const foreign = rowCurrency !== accountCurrency;
  // Not converted for want of a rate: the person says what the account was charged instead.
  const awaitsCharge =
    foreign &&
    transaction.fxStatus === "missing" &&
    transaction.bankSynced !== true;
  const bankDay = bankDayOf(transaction);
  const savedDate =
    transaction.dateEditable || bankDay !== undefined
      ? localCalendarDay(transaction.transactionDate)
      : undefined;
  const formSchema = z.object({
    updatedAmount: zLocaleNumber(locale, t("invalid-amount"), {
      expressions: { currency: rowCurrency },
    }),
    chargedAmount: zOptionalLocaleNumber(locale, t("invalid-amount"), {
      expressions: { currency: accountCurrency },
    }),
    notes: z.string().max(1000, t("invalid-notes")).optional(),
    transactionDate: z.iso
      .date(t("invalid-date"))
      .superRefine((day, context) => {
        const refusal =
          bankDay !== undefined && day !== savedDate
            ? ownDateRefusal(day, bankDay)
            : null;
        if (refusal)
          context.addIssue({
            code: "custom",
            message: t(`ownDate.${refusal}`, { days: OWN_DATE_LIMIT_DAYS }),
          });
      })
      .optional(),
  });

  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: {
      updatedAmount: rowAmount,
      chargedAmount: "",
      notes: transaction.notes ?? "",
      transactionDate: savedDate,
    },
  });
  const {
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = form;
  const [refusal, setRefusal] = useState<TransactionEditRefusal | null>(null);
  const changeOpen = (open: boolean) => {
    if (isSubmitting) return;
    if (!open) setRefusal(null);
    onOpenChange(open);
  };
  const watchedAmount = useWatch({
    control: form.control,
    name: "updatedAmount",
  });

  const fundable = fundableAmounts(transaction);
  const canFundWithGoal = fundable.length > 0;

  // What split lines must add up to: the amount in the field (when it reads as a non-zero
  // number), so an amount edit and a split are saved together, in the settlement currency.
  const typed =
    typeof watchedAmount === "string"
      ? parseAmountInput(watchedAmount, locale, rowCurrency)
      : Number(watchedAmount ?? rowAmount);
  const splitTotalUnits = useMemo(
    () =>
      amountToUnits(
        typed !== null && Number.isFinite(typed) && typed !== 0
          ? editedAmount(transaction, typed)
          : rowAmount,
      ),
    [rowAmount, transaction, typed],
  );
  const split = useSplitDraft(transaction, splitTotalUnits);
  const amountFieldChanged = splitTotalUnits !== amountToUnits(rowAmount);

  const editTransactionMutation = useEditTransaction();
  const setTransactionSplitsMutation = useSetTransactionSplits();
  const setTransactionTagsMutation = useSetTransactionTags();
  const queryClient = useQueryClient();

  const initialTagKeys = useMemo(
    () => (transaction.tags ?? []).map((tag) => tag.tagKey),
    [transaction.tags],
  );
  const [tagKeys, setTagKeys] = useState<number[]>(initialTagKeys);
  const savedTags = useSavedValue(initialTagKeys);
  const savedNotes = useSavedValue(transaction.notes?.trim() || null);
  const [creatingRule, setCreatingRule] = useState(false);
  const [applyingRule, setApplyingRule] = useState<Rule | null>(null);
  const closeApplyingRule = useCallback(() => setApplyingRule(null), []);
  const initialTransfer = isTransferType(transaction.transactionTypeKey?.name);
  const initialDestination: TransferDestination | null =
    transaction.transferDestination
      ? {
          type: transaction.transferDestination.type,
          key: transaction.transferDestination.key,
        }
      : null;
  const [isTransfer, setIsTransfer] = useState(initialTransfer);
  const [transferDestination, setTransferDestination] =
    useState<TransferDestination | null>(initialDestination);
  const savedRow = useSavedValue<SavedRow>({
    amount: awaitsCharge ? null : rowAmount,
    currency: rowCurrency,
    date: savedDate,
    destination: initialDestination,
    transfer: initialTransfer,
  });
  // What the transaction amounts to since an earlier save, which its split has to add up to.
  const [settlement, setSettlement] = useState<{
    amount: number;
    currency: string;
  } | null>(null);
  // The row's direction is its stored amount's sign. An amount edit keeps the direction from before
  // any edit, so it changes this one only on a row an earlier edit, or the bank, turned around.
  // No money is no transfer: the server ends one whose amount becomes 0, and there is none to mark.
  const marksNothing = isTransfer && typed === 0 && !awaitsCharge;
  const transferEdit: TransferEdit = Object.assign(
    {},
    ...(marksNothing ? [] : savedRow.known).map((known) =>
      buildTransferEdit(
        {
          amount: rowAmount,
          transactionType: transferTypeFor(rowAmount, known.transfer),
          transferDestination: known.destination,
        },
        { transfer: isTransfer, destination: transferDestination },
      ),
    ),
  );
  const transferChanged = Object.keys(transferEdit).length > 0;
  const paired = usePairedEntryChoice([transaction]);
  const accountTarget = transferEdit.transferDestination?.type === "account"
    ? transferEdit.transferDestination.key : undefined;
  const draftDate = useWatch({ control: form.control, name: "transactionDate" });
  const preview = useTransferPreview(transaction.transactionKey, accountTarget, {
    transactionDate: draftDate && draftDate !== savedDate ? draftDate : undefined,
    updatedAmount: amountFieldChanged ? unitsToNumber(splitTotalUnits) : undefined,
  });
  const [addIncoming, setAddIncoming] = useState(true);
  const [receivedDraft, setReceivedDraft] = useState<string | null>(null);
  const manual = preview.data?.kind === "manual" ? preview.data : null;
  const destinationRefusal = transferRefusalKey(preview.error);
  const received = receivedDraft ?? formatLocaleNumberInput(manual?.amount, locale);
  const amountReceived = parseLocaleNumber(received, locale) ?? 0;
  const incomingBlocked = accountTarget !== undefined && (
    preview.isPending || preview.isError ||
    (manual?.differentCurrency && addIncoming && (!Number.isFinite(amountReceived) || amountReceived <= 0))
  );
  const tagsChanged = savedTags.known.some((known) => !sameTags(known, tagKeys));

  const notifyError = (error: unknown, ofTransaction: boolean) => {
    if (notifyIfRateLimited(error)) return;
    if (isDemoReadOnlyError(error)) {
      toast.error(t("demo-read-only-title"), {
        description: t("demo-read-only-description"),
        duration: 9000,
      });
      return;
    }

    // The bank changed its date since the row was loaded, or it is still yesterday for the server.
    const code = getApiErrorCode(error);
    const refusedTransfer = transferRefusalKey(error);
    if (refusedTransfer) {
      toast.error(t(`transferEdit.${refusedTransfer}`), { duration: 9000 });
      // The account, or a deposit there, changed since the offer was shown.
      if (accountTarget !== undefined) void preview.refetch();
      return;
    }
    if (code === API_ERROR_CODE.TRANSFER_MATCHING_BUSY) {
      toast.error(t("transferEdit.busy"));
      return;
    }
    const refusal =
      code === API_ERROR_CODE.TRANSACTION_DATE_TOO_FAR
        ? "too-far"
        : code === API_ERROR_CODE.TRANSACTION_DATE_IN_FUTURE
          ? "future"
          : null;
    if (refusal) {
      toast.error(t(`ownDate.${refusal}`, { days: OWN_DATE_LIMIT_DAYS }), {
        duration: 9000,
      });
      return;
    }

    // Said beside Save, not in a toast: the sheet covers a toast's button, and the way out is here.
    const refused = transactionEditRefusal(error, { ofTransaction });
    if (refused) {
      // Opened again, the row is the current one.
      if (refused.key === "changed") void invalidateTransactions(queryClient);
      setRefusal(refused);
      return;
    }

    // Shared since the row was loaded: its split is the group's.
    if (code === API_ERROR_CODE.TRANSACTION_IN_EXPENSE_GROUP) {
      toast.error(t("expenseGroups.errors.transaction-in-group"), {
        duration: 9000,
      });
      return;
    }

    // A viewer's or a view-only member's refusal has its own toast (HouseholdReadOnlyNotifier).
    if (accountAccessErrorKey(error) || isHouseholdReadOnlyError(error)) return;
    toast.error(t("toast-edit-transaction-error"), { duration: 9000 });
  };

  const onSubmit: SubmitHandler<FormSchema> = async (data) => {
    if (incomingBlocked) return;
    setRefusal(null);
    // Only what the person changed is sent (`useSavedValue`): an unchanged amount or tag list is no request.
    const charged = data.chargedAmount
      ? editedAmount(transaction, data.chargedAmount)
      : undefined;
    const next: SavedRow = {
      amount: awaitsCharge
        ? (charged ?? null)
        : editedAmount(transaction, data.updatedAmount),
      currency: charged === undefined ? rowCurrency : accountCurrency,
      date: savedDate === undefined ? undefined : data.transactionDate,
      // Money in, and what is no transfer, went nowhere.
      destination: isTransfer && rowAmount < 0 ? transferDestination : null,
      transfer: isTransfer,
    };
    const updatedAmount = next.amount ?? undefined;
    const amountChanged =
      updatedAmount !== undefined &&
      savedRow.known.some(
        ({ amount, currency }) =>
          amount !== updatedAmount || currency !== next.currency,
      );
    let savedSettlement = settlement;
    const dateChanged = savedRow.known.some(({ date }) => date !== next.date);
    const notes = data.notes?.trim() || null;
    const notesChanged =
      transaction.notes !== undefined &&
      savedNotes.known.some((known) => known !== notes);
    // What went through, even when a later step fails: refreshed once, in `finally`.
    const saved: TransactionEditSaved = {
      amount: false,
      transfer: false,
      split: false,
      tags: false,
      date: false,
    };
    let done = false;
    // Whether a 404 of the request under way means the row is gone: one that changes it, and names no
    // destination that could be what is missing.
    let ofTransaction = false;
    try {
      // Together: a new date can change the amount too, and either may ask about a transfer's added entry.
      // Cancelling then has saved nothing.
      if (amountChanged || transferChanged || dateChanged) {
        ofTransaction = !transferEdit.transferDestination;
        let deletedEntry = false;
        const response = await paired.run((pairedEntry, reply) => {
          deletedEntry = pairedEntry === "delete";
          return savedRow.save(next, () =>
            editTransactionMutation.mutateAsync({
              transactionKey: transaction.transactionKey,
              ...(amountChanged && { updatedAmount }),
              ...(amountChanged && foreign && { settlementCurrency: next.currency }),
              ...transferEdit,
              ...(manual && addIncoming && {
                transferIncoming: manual.differentCurrency && receivedDraft !== null ? { amount: amountReceived } : {},
              }),
              ...(dateChanged && {
                // The bank's own day is no date of the person's: the row follows the bank again.
                transactionDate: data.transactionDate === bankDay ? null : data.transactionDate,
              }),
              ...(pairedEntry && { pairedEntry }),
              ...reply,
            }),
            (answer) => {
              const type = answer?.data.transaction.transactionTypeKey?.name;
              if (type === undefined || isTransferType(type)) return next;
              return { ...next, destination: null, transfer: false };
            },
          );
        });
        if (response === null) return;
        const row = response?.data.transaction;
        // A new date can change the amount too.
        if (row) {
          savedSettlement = {
            amount: row.settlementAmount,
            currency: row.settlementCurrencyKey.code,
          };
          setSettlement(savedSettlement);
        }
        saved.amount = amountChanged || Boolean(manual && addIncoming) || deletedEntry;
        saved.date = dateChanged;
        saved.transfer = transferChanged;
        ofTransaction = false;
      }
      if (split.changed) {
        try {
          const lines = toSplitRequest(split.lines, split.summary);
          await split.save(() =>
            setTransactionSplitsMutation.mutateAsync({
              transactionKey: transaction.transactionKey,
              // The lines were typed for the amount shown, which may be another one now, or in the
              // account's currency.
              lines:
                savedSettlement
                  ? rescaleSplitRequest(lines, savedSettlement.amount)
                  : lines,
            }),
          );
          saved.split = true;
        } catch (error) {
          const key = splitSaveErrorKey(error);
          if (key) {
            toast.error(t(`transactionSplit.${key}`), { duration: 9000 });
            return;
          }
          throw error;
        }
      }
      if (tagsChanged) {
        await savedTags.save(tagKeys, () =>
          setTransactionTagsMutation.mutateAsync({
            transactionKey: transaction.transactionKey,
            tagKeys,
          }),
        );
        saved.tags = true;
      }
      if (notesChanged) {
        await savedNotes.save(notes, () =>
          editTransactionMutation.mutateAsync({ transactionKey: transaction.transactionKey, notes }),
        );
        saved.notes = true;
      }
      done = true;
    } catch (error) {
      notifyError(error, ofTransaction);
    } finally {
      await refreshAfterTransactionEdit(
        queryClient,
        transaction.transactionKey,
        saved,
      );
    }
    if (!done) return;
    reset();
    onOpenChange(false);
  };

  return (
    <EditSheet open={isOpen} onOpenChange={changeOpen}>
      {paired.dialog}
      <EditContent
        className={
          isDesktop
            ? "flex w-full flex-col sm:max-w-lg"
            : "flex max-h-[92dvh] flex-col"
        }
      >
        <EditHeader className="shrink-0 text-left">
          <EditTitle>{t("edit-transaction")}</EditTitle>
          <EditDescription>{t("edit-transaction-description")}</EditDescription>
        </EditHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 md:px-0">
          <Form {...form}>
            <form
              className="my-4 w-full space-y-4 md:my-8 md:space-y-6"
              // The date's limits are explained in the app's language, not by the browser.
              noValidate
              onSubmit={handleSubmit(onSubmit)}
              id="edit-account-transaction-form"
            >
              {savedDate !== undefined && (
                <FormField
                  control={form.control}
                  name="transactionDate"
                  render={({ field }) => (
                    <TransactionDateField
                      bankDay={bankDay}
                      disabled={isSubmitting}
                      field={field}
                      onUseBankDay={() => {
                        form.setValue("transactionDate", bankDay, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                        form.setFocus("transactionDate");
                      }}
                    />
                  )}
                />
              )}
              {awaitsCharge ? (
                <FormField
                  control={form.control}
                  name="chargedAmount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("transaction-charged-amount", {
                          currency: accountCurrency,
                        })}
                      </FormLabel>
                      <FormControl>
                        <Input
                          type="tel"
                          inputMode="decimal"
                          {...field}
                          value={formatLocaleNumberInput(field.value, locale)}
                        />
                      </FormControl>
                      <AmountExpressionHint
                        currency={accountCurrency}
                        locale={locale}
                        value={String(field.value ?? "")}
                      />
                      <FormDescription>
                        {t("original-settlement-amount")}<Colon />{" "}
                        <Amount value={rowAmount} currency={rowCurrency} />
                        {". "}
                        {t("fx.not-converted-hint", { currency: rowCurrency })}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : (
                <FormField
                  control={form.control}
                  name="updatedAmount"
                  defaultValue={rowAmount}
                  render={({ field }) => {
                    const settleExpression = () => {
                      const result = amountExpressionResult(
                        String(field.value ?? ""),
                        locale,
                        rowCurrency,
                      );
                      if (result === null) return false;
                      field.onChange(formatLocaleNumberInput(result, locale));
                      return true;
                    };
                    return (
                      <FormItem>
                        <FormLabel>{t("amount")}</FormLabel>
                        <FormControl>
                          <Input
                            type="tel"
                            inputMode="decimal"
                            {...field}
                            value={formatLocaleNumberInput(field.value, locale)}
                            onBlur={() => {
                              field.onBlur();
                              settleExpression();
                            }}
                            onKeyDown={(event) => {
                              // Enter settles the expression; a second Enter submits.
                              if (event.key === "Enter" && settleExpression()) {
                                event.preventDefault();
                              }
                            }}
                          />
                        </FormControl>
                        <AmountExpressionHint
                          currency={rowCurrency}
                          locale={locale}
                          value={String(field.value ?? "")}
                        />
                        <FormDescription>
                          {t("original-settlement-amount")}<Colon />{" "}
                          <Amount
                            value={
                              transaction.uneditedSettlementAmount ??
                              transaction.settlementAmount
                            }
                            currency={transaction.settlementCurrencyKey.code}
                          />
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    );
                  }}
                />
              )}
              {/* Its category, or the lines of its split. */}
              <TransactionSplitField
                split={split}
                transaction={transaction}
                categories={categories}
                amountChanged={amountFieldChanged}
                disabled={isSubmitting}
                onRemoved={() => changeOpen(false)}
              />
              {/* Shared with an expense group: who paid and each person's share. Saves at once. */}
              <TransactionExpenseGroupField
                transaction={transaction}
                categories={categories}
                disabled={isSubmitting}
                onChanged={() => changeOpen(false)}
              />
              {/* Money in paying back an expense, or what paid this expense back. Saves at once. */}
              <TransactionReimbursementField
                transaction={transaction}
                disabled={isSubmitting}
              />
              {/* Whose spending it counts as, in a household of more than one. Saves at once. */}
              <TransactionSpentByField
                transaction={transaction}
                disabled={isSubmitting}
              />
              {/* The transaction's tags, with "create tag" inline. */}
              <div className="space-y-2">
                <Label htmlFor="edit-transaction-tags">
                  {t("transactionTags.label")}
                </Label>
                <TagPicker
                  id="edit-transaction-tags"
                  value={tagKeys}
                  onChange={setTagKeys}
                  disabled={isSubmitting}
                />
              </div>
              <TransactionTransferFields
                accountKey={transaction.accountKey.accountKey}
                amount={rowAmount}
                destination={transferDestination}
                disabled={isSubmitting}
                isTransfer={isTransfer}
                onDestinationChange={(destination) => {
                  setTransferDestination(destination);
                  setAddIncoming(true);
                  setReceivedDraft(null);
                }}
                onTransferChange={(transfer) => {
                  setIsTransfer(transfer);
                  if (!transfer) setTransferDestination(null);
                }}
              />
              {transferEdit.transferDestination && (
                <div className="space-y-3">
                  {transferEdit.transferDestination.type !== "account" ? (
                    <p className="text-muted-foreground text-sm">{t("transferEdit.noteOnly")}</p>
                  ) : destinationRefusal ? (
                    <p role="alert" className="text-destructive-text text-sm">{t(`transferEdit.${destinationRefusal}`)}</p>
                  ) : preview.isError ? (
                    <Button type="button" variant="outline" onClick={() => void preview.refetch()}>{t("transferEdit.previewError")}</Button>
                  ) : preview.isPending ? (
                    <p role="status">{t("loading")}</p>
                  ) : preview.data?.kind === "bank" ? (
                    <p className="text-muted-foreground text-sm">{t("transferEdit.bankNote")}</p>
                  ) : preview.data?.kind === "review" ? (
                    <p className="text-muted-foreground text-sm">{t("transferEdit.ambiguous")}</p>
                  ) : manual ? (
                    <>
                      <label className="flex items-center justify-between gap-3 text-sm font-medium">
                        {t("transferEdit.addIncoming")}
                        <Switch checked={addIncoming} disabled={isSubmitting} onCheckedChange={setAddIncoming} />
                      </label>
                      {addIncoming && manual.differentCurrency && (
                        <label className="grid gap-2 text-sm">
                          {t("transferEdit.received")} ({manual.currency})
                          <Input inputMode="decimal" disabled={isSubmitting} value={received} onChange={(event) => setReceivedDraft(event.target.value)} />
                          {manual.amount === null && <span className="text-muted-foreground">{t("transferEdit.noRate")}</span>}
                        </label>
                      )}
                    </>
                  ) : null}
                </div>
              )}
              {/* Receipts, invoices and warranties kept with the purchase. */}
              <TransactionAttachments
                disabled={isSubmitting}
                transactionKey={transaction.transactionKey}
              />
              <div className="bg-muted space-y-3 rounded-md p-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium">
                    {t("goals.fund-transaction")}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {canFundWithGoal
                      ? t("goals.fund-transaction-description")
                      : t(
                          rowAmount < 0
                            ? "goals.fund-transaction-no-amount"
                            : "goals.fund-transaction-disabled",
                        )}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!canFundWithGoal}
                  onClick={() =>
                    onFundGoal({
                      amounts: fundable,
                      transactionKey: transaction.transactionKey,
                    })
                  }
                >
                  {t("goals.fund-transaction-action")}
                </Button>
              </div>
              {transaction.notes !== undefined ? (
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("notes")}</FormLabel>
                      <FormControl>
                        <Textarea placeholder={t("transaction-notes-placeholder")} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : null}
              <p className="text-muted-foreground text-sm">
                {t("original-description")}<Colon />{" "}
                {transaction.descriptionDirty || transaction.description}
              </p>
            </form>
          </Form>
          <div className="bg-muted mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md p-4">
            <p className="text-muted-foreground text-sm">
              {t("rules.from-transaction-hint")}
            </p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreatingRule(true)}
            >
              {t("rules.from-transaction")}
            </Button>
          </div>
          {creatingRule ? (
            <RuleEditorDialog
              open
              initialForm={formFromTransaction(transaction)}
              onOpenChange={setCreatingRule}
              onSaved={(saved) => {
                if (saved.active) setApplyingRule(saved);
              }}
            />
          ) : null}
          {applyingRule ? (
            <ApplyRulesDialog
              key={applyingRule.ruleKey}
              target={{ ruleKey: applyingRule.ruleKey }}
              ruleName={applyingRule.name}
              offer
              onClose={closeApplyingRule}
            />
          ) : null}
          <div className="border-border border-t pt-4">
            <TransactionActivity transactionId={transaction.transactionKey} />
          </div>
        </div>
        {refusal ? (
          <TransactionEditRefused refusal={refusal} transaction={transaction} />
        ) : null}
        <EditFooter className="border-border shrink-0 flex-row gap-2 border-t pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-0 [&>button]:flex-1 md:[&>button]:flex-none">
          <Button
            type="button"
            variant="secondary"
            disabled={isSubmitting}
            onClick={() => changeOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            type="submit"
            loading={isSubmitting}
            // Lines that do not add up to the amount cannot be saved.
            disabled={isSubmitting || split.blocked || incomingBlocked}
            form="edit-account-transaction-form"
          >
            {t("save")}
          </Button>
        </EditFooter>
      </EditContent>
    </EditSheet>
  );
}
