"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Plus, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { SubmitHandler } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  toTransactionRequest,
  type TransactionFormValues,
} from "@/lib/account/transaction-form-schema";
import { Account } from "@/lib/api/account/useAccounts";
import useConfirmTransactionOcr from "@/lib/api/account/useConfirmTransactionOcr";
import useCreateTransaction from "@/lib/api/account/useCreateTransaction";
import type { TransactionOCRInfo } from "@/lib/api/account/useCreateTransactionOcr";
import useRejectTransactionOcr from "@/lib/api/account/useRejectTransactionOcr";
import {
  accountAmountRequired,
  isDemoReadOnlyError,
  isReceiptAlreadyConfirmedError,
  isSaveUnconfirmedError,
} from "@/lib/api/errors";
import { useFeature } from "@/lib/api/instance/useInstance";
import useAiHidden from "@/lib/api/user-preferences/useAiHidden";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { cn } from "@/lib/utils";
import { invalidateAccounts } from "@/lib/utils/queryInvalidation";
import { useLocalStorageItem } from "@/lib/utils/useLocalStorageItem";

import AccountTransactionAddForm from "./AccountTransactionAddForm";
import AccountTransactionOcrContent from "./AccountTransactionOcrContent";

interface AccountTransactionAddModalProps {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  accounts: Account[];
  trigger?: React.ReactNode;
}

/** Scanning a receipt in one entry of the form; `receipt` once it has been read. */
interface ReceiptScan {
  entryId: number;
  receipt?: { data: TransactionOCRInfo; importId: number };
}

enum TransactionAddStep {
  MANUAL,
  OCR,
  OCR_FILLED,
}

const AccountTransactionAddModal: React.FC<AccountTransactionAddModalProps> = ({
  isOpen,
  setOpen,
  accounts,
  trigger,
}) => {
  const t = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();

  const queryClient = useQueryClient();

  const onlyAccountKey =
    accounts.length === 1 ? accounts[0].accountKey : undefined;
  // Each opening of the form, and each account it is opened for, is a new entry.
  // A receipt belongs to the entry it was scanned in and never shows in another.
  const [entry, setEntry] = useState({
    accountKey: onlyAccountKey,
    id: 0,
    isOpen,
  });
  const accountKey = onlyAccountKey ?? entry.accountKey;
  if (entry.isOpen !== isOpen || entry.accountKey !== accountKey) {
    const isReopened = isOpen && !entry.isOpen;
    const isOtherAccount =
      entry.accountKey !== undefined && entry.accountKey !== accountKey;
    setEntry({
      accountKey,
      id: isReopened || isOtherAccount ? entry.id + 1 : entry.id,
      isOpen,
    });
  }
  const [scan, setScan] = useState<ReceiptScan>();
  // The currencies the server found no rate for: the form then asks what was charged.
  const [charge, setCharge] = useState<{
    currencies: { accountCurrency: string; transactionCurrency: string };
    entryId: number;
  }>();
  const receipt = scan?.entryId === entry.id ? scan.receipt : undefined;
  const currentStep =
    scan?.entryId !== entry.id
      ? TransactionAddStep.MANUAL
      : receipt
        ? TransactionAddStep.OCR_FILLED
        : TransactionAddStep.OCR;

  // The entry now on screen, for requests that answer after it was closed.
  const openEntryId = useRef<number | undefined>(undefined);
  useEffect(() => {
    openEntryId.current = isOpen ? entry.id : undefined;
    return () => {
      openEntryId.current = undefined;
    };
  }, [entry.id, isOpen]);

  // The OCR step remembers the user's terms acceptance in localStorage.
  const storedTermsAccept = useLocalStorageItem("terms_and_conditions_accept");
  const termsAndConditionsAccept =
    storedTermsAccept === null ? undefined : Boolean(storedTermsAccept);

  const createTransactionMutation = useCreateTransaction();
  const confirmTransactionOcrMutation = useConfirmTransactionOcr();
  const rejectTransactionOcrMutation = useRejectTransactionOcr();

  const isSaving =
    createTransactionMutation.isPending ||
    confirmTransactionOcrMutation.isPending;

  const showError = (error: unknown) => {
    if (isDemoReadOnlyError(error)) {
      toast.error(t("demo-read-only-title"), {
        description: t("demo-read-only-description"),
        duration: 9000,
      });
      return;
    }
    toast.error(t("toast-add-transaction-error"), { duration: 9000 });
  };

  /**
   * The server had saved the receipt although its answer never arrived. It holds
   * what was sent then, not what may have been changed since.
   */
  const reportAlreadySaved = async () => {
    toast.success(t("toast-receipt-already-saved"), { duration: 9000 });
    await invalidateAccounts(queryClient);
  };

  const onOcrComplete = (importId: number, data: TransactionOCRInfo) => {
    if (openEntryId.current !== entry.id) {
      // The form this receipt was for is gone. Nobody is waiting for the
      // answer, so a failure to discard it is not reported.
      rejectTransactionOcrMutation
        .mutateAsync({ transactionOcrImportId: importId })
        .catch(() => undefined);
      return;
    }
    setScan({ entryId: entry.id, receipt: { data, importId } });
  };

  /** Saves the entry and closes it; on failure it stays open as typed. */
  const save = async (send: () => Promise<unknown>) => {
    let response: unknown;
    try {
      response = await send();
    } catch (error) {
      if (isReceiptAlreadyConfirmedError(error)) {
        if (openEntryId.current === entry.id) setOpen(false);
        await reportAlreadySaved();
        return;
      }
      const currencies = accountAmountRequired(error);
      if (currencies) {
        setCharge({ currencies, entryId: entry.id });
        return;
      }
      if (isSaveUnconfirmedError(error)) return;
      if (!notifyIfRateLimited(error)) showError(error);
      return;
    }
    if (openEntryId.current === entry.id) setOpen(false);
    toast.success(t("toast-add-transaction-success"), { duration: 9000 });
    // Warn-and-allow: the transaction was created; just flag a likely duplicate.
    const possibleDuplicate = (
      response as { data?: { possibleDuplicate?: boolean } } | undefined
    )?.data?.possibleDuplicate;
    if (possibleDuplicate) {
      toast.warning(t("toast-possible-duplicate"), { duration: 9000 });
    }
    await invalidateAccounts(queryClient);
  };

  const onSubmit: SubmitHandler<TransactionFormValues> = (data) =>
    save(() =>
      receipt
        ? confirmTransactionOcrMutation.mutateAsync({
            transactionOcrImportId: receipt.importId,
            ...toTransactionRequest(data),
          })
        : createTransactionMutation.mutateAsync(toTransactionRequest(data)),
    );

  const _setOpen = async (open: boolean) => {
    setOpen(open);

    if (!open && receipt) {
      try {
        await rejectTransactionOcrMutation.mutateAsync({
          transactionOcrImportId: receipt.importId,
        });
      } catch (error) {
        if (isReceiptAlreadyConfirmedError(error)) await reportAlreadySaved();
        else showError(error);
      }
    }
  };

  // Receipt scanning needs a vision model on the server, and this person must not have hidden AI.
  const ocrAvailable = useFeature((features) => features.ai.ocr);
  const aiHidden = useAiHidden();
  const canScanReceipt = ocrAvailable && !aiHidden;

  const renderFooterButtons = () => {
    switch (currentStep) {
      case TransactionAddStep.MANUAL:
        return (
          <div className={cn("grid grid-cols-1 gap-2", canScanReceipt && "md:grid-cols-2")}>
            {canScanReceipt && (
              <Button
                type="button"
                variant="outline"
                loading={createTransactionMutation.isPending}
                onClick={() => setScan({ entryId: entry.id })}
              >
                <Sparkles className="size-4" />
                {t("autofill-transaction")}
              </Button>
            )}
            <Button
              type="submit"
              loading={createTransactionMutation.isPending}
              disabled={createTransactionMutation.isPending}
              form="add-account-transaction-form"
            >
              {t("add-transaction")}
            </Button>
          </div>
        );
      case TransactionAddStep.OCR:
        return (
          <Button
            type="submit"
            loading={createTransactionMutation.isPending}
            form="add-account-transaction-form"
          >
            {t("extract-data")}
          </Button>
        );
      case TransactionAddStep.OCR_FILLED:
        return (
          <Button
            type="submit"
            loading={confirmTransactionOcrMutation.isPending}
            form="add-account-transaction-form"
          >
            {confirmTransactionOcrMutation.isPending
              ? t("submitting")
              : t("submit")}
          </Button>
        );
    }
  };

  const title = () => {
    switch (currentStep) {
      case TransactionAddStep.MANUAL:
      case TransactionAddStep.OCR_FILLED:
        return t("add-transaction");
      case TransactionAddStep.OCR:
        return t("extract-from-invoice");
    }
  };

  const renderContent = () => {
    switch (currentStep) {
      case TransactionAddStep.MANUAL:
      case TransactionAddStep.OCR_FILLED:
        return (
          <AccountTransactionAddForm
            key={`${entry.id}-${receipt?.importId ?? "manual"}`}
            accounts={accounts}
            chargeRequired={
              charge?.entryId === entry.id ? charge.currencies : undefined
            }
            ocrData={receipt?.data}
            onSubmit={onSubmit}
          />
        );
      case TransactionAddStep.OCR:
        return (
          <AccountTransactionOcrContent
            key={entry.id}
            termsAndConditionsAccept={termsAndConditionsAccept}
            onOcrComplete={onOcrComplete}
          />
        );
    }
  };

  return (
    <DrawerDialog
      mobileForm="multiple-actions"
      open={isOpen}
      onOpenChange={_setOpen}
      // Closing while it saves would lose what was typed if the save then failed.
      dismissible={!isSaving}
      title={title()}
      trigger={
        // `trigger={null}` means the caller opens this modal itself (e.g. an
        // `isOpen`/`setOpen`-controlled call site with no visible button) and
        // wants no trigger rendered at all — distinct from "not passed",
        // which falls back to the default button. `trigger ?? <Button>` alone
        // can't tell those apart, since `null` is nullish too. Passing an
        // empty Fragment instead doesn't work: Radix's
        // `DialogTrigger asChild` clones its own props (e.g. `type`)
        // onto that Fragment, which can only accept `key`/`children` and
        // logs "Invalid prop `type` supplied to `React.Fragment`" on every
        // render. Matches the `trigger !== undefined` pattern in
        // PortfolioTransactionAddModal.
        trigger !== undefined ? (
          (trigger ?? undefined)
        ) : (
          <Button className="grow">
            <Plus className="size-4" />
            {t("add-transaction")}
          </Button>
        )
      }
      footer={renderFooterButtons()}
    >
      {renderContent()}
    </DrawerDialog>
  );
};

export default AccountTransactionAddModal;
