"use client";

import { Link, Plus, Unlink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";

import { AccountMark } from "@/components/account/AccountMark";
import OpenBankingNotice from "@/components/account/OpenBankingNotice";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/ui/Form";
import type { Account } from "@/lib/api/account/useAccounts";
import type { Account as BudgetAccount } from "@/lib/api/budget/useBudgetAccounts";
import {
  type BudgetVisibility,
  linkableAccountsFor,
  linkedAccountKeysWithin,
} from "@/lib/budget/visibility";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useStaysOpen } from "@/lib/household/useStaysOpen";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "../ui/accordion";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { DrawerDialog } from "../ui/dialog-responsive";
import { Label } from "../ui/Label";
import { Separator } from "../ui/separator";
import { Spinner } from "../ui/Spinner";
import { Heading, Text } from "../ui/Typography";

interface BudgetAccountSelectModalProps {
  isOpen: boolean;
  isLoadingRequisition: boolean;
  accounts: Account[] | undefined;
  budgetAccounts: BudgetAccount[] | undefined;
  /** A household budget is offered only accounts that are not private. */
  budgetVisibility: BudgetVisibility;
  setOpen: (open: boolean) => void;
  onAccountsSelected: (accountKeys: number[]) => Promise<void>;
  onAddSyncAccountClick: () => void;
  onAddOfflineAccountClick: () => void;
}

interface AccountTransactionFormData {
  selectedAccounts: number[];
}

const BudgetAccountSelectModal = ({
  isOpen,
  isLoadingRequisition,
  accounts: visibleAccounts,
  budgetAccounts,
  budgetVisibility,
  setOpen,
  onAccountsSelected,
  onAddSyncAccountClick,
  onAddOfflineAccountClick,
}: BudgetAccountSelectModalProps) => {
  const t = useTranslations();
  const { canWrite: writer } = useHouseholdWriteAccess();
  const staysOpen = useStaysOpen(isOpen, writer);
  const canWrite = writer || staysOpen;
  const accounts = useMemo(
    () =>
      visibleAccounts
        ? linkableAccountsFor(visibleAccounts, budgetVisibility)
        : undefined,
    [visibleAccounts, budgetVisibility],
  );
  const privateAccountsExcluded =
    !!visibleAccounts && !!accounts && accounts.length < visibleAccounts.length;
  const hasAccounts = !!accounts && accounts.length > 0;
  // Linking what already exists is the usual job here; adding a new account
  // stays one click away instead of sharing the dialog with the list.
  const [showAddAccount, setShowAddAccount] = useState(false);
  const methods = useForm<AccountTransactionFormData>({
    defaultValues: { selectedAccounts: [] },
  });

  const {
    handleSubmit,
    formState: { isDirty, isSubmitting },
    reset,
  } = methods;

  // Only what the list offers starts checked: a link it no longer offers (a
  // private account on a household budget) would make the API refuse the save.
  useEffect(() => {
    if (!isOpen) {
      reset();
      return;
    }
    if (!budgetAccounts || !accounts || isDirty) return;
    reset({
      selectedAccounts: linkedAccountKeysWithin(
        budgetAccounts.map((account) => account.accountKey),
        accounts,
      ),
    });
  }, [budgetAccounts, accounts, isOpen, isDirty, reset]);

  const onAccountSelect = (accountId: number) => {
    const selectedAccounts = methods.getValues("selectedAccounts");
    if (selectedAccounts.includes(accountId)) {
      const accountsWithoutAccount = selectedAccounts.filter(
        (id) => id !== accountId,
      );
      methods.setValue("selectedAccounts", accountsWithoutAccount, {
        shouldDirty: true,
      });
    } else {
      methods.setValue("selectedAccounts", [...selectedAccounts, accountId], {
        shouldDirty: true,
      });
    }
  };

  const onSubmit = async (data: AccountTransactionFormData) => {
    if (accounts)
      await onAccountsSelected(
        linkedAccountKeysWithin(data.selectedAccounts, accounts),
      );
  };

  if (!canWrite) {
    // Keep the same visibility boundary as the picker, even for old links.
    const linkedKeys = new Set(budgetAccounts?.map((account) => account.accountKey));
    const linked = accounts?.filter((account) => linkedKeys.has(account.accountKey));
    if (!linked?.length) return null;
    const title = t("linked-accounts", { count: linked.length });
    return (
      <DrawerDialog
        open={isOpen}
        onOpenChange={setOpen}
        title={title}
        trigger={
          <Button variant="outline" data-testid="budget-accounts-linked">
            {title}
            <Link className="icon-control" />
          </Button>
        }
      >
        <ul className="divide-border divide-y">
          {linked.map((account) => (
            <li key={account.accountKey} className="flex items-center gap-3 py-3 text-sm font-medium">
              <AccountMark
                className="size-8"
                account={account}
                label={account.accountName ?? t("unknown")}
              />
              <span className="min-w-0 break-words">{account.accountName ?? t("unknown")}</span>
            </li>
          ))}
        </ul>
      </DrawerDialog>
    );
  }

  const triggerButton = (
    <Button variant="outline" loading={!accounts || !budgetAccounts}>
      {!!budgetAccounts
        ? budgetAccounts.length === 0
          ? t("link-account")
          : t("linked-accounts", { count: budgetAccounts.length })
        : undefined}
      <Link className="icon-control" />
    </Button>
  );

  return (
    <DrawerDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) setShowAddAccount(false);
        setOpen(open);
      }}
      title={t("link-account")}
      description={t("link-account-subtitle")}
      trigger={triggerButton}
    >
      {isLoadingRequisition ? (
        <div className="flex size-full min-h-80 cursor-pointer flex-col items-center justify-center gap-4 overflow-auto p-4 text-center md:px-px">
          <div className="bg-secondary rounded-full p-6">
            <Spinner size="large" />
          </div>
          <Text>{t("alert-processing-account-data-budget")}</Text>
        </div>
      ) : (
        <div className="space-y-6">
          {privateAccountsExcluded ? (
            <Text variant="smallText" className="text-muted-foreground">
              {t("budgetVisibility.private-accounts-excluded")}
            </Text>
          ) : null}
          {accounts && accounts.length > 0 && (
            <>
              <div className="space-y-4">
                <Heading variant="h3" className="text-lg font-semibold">
                  {t("existing-accounts")}
                </Heading>
                <Form {...methods}>
                  <form
                    className="w-full space-y-4"
                    onSubmit={handleSubmit(onSubmit)}
                    id="select-budget-account-modal"
                  >
                    <FormField
                      control={methods.control}
                      name="selectedAccounts"
                      render={({ field }) => (
                        <FormItem className="space-y-3">
                          <FormControl>
                            <div className="space-y-3">
                              {accounts.map((account) => {
                                const controlId = `budget-account-${account.accountKey}`;

                                return (
                                  <div
                                    className="hover:bg-muted/50 flex items-center space-x-3 rounded-lg border p-3"
                                    key={account.accountKey}
                                  >
                                    <Checkbox
                                      id={controlId}
                                      checked={field.value.includes(
                                        account.accountKey,
                                      )}
                                      onCheckedChange={() =>
                                        onAccountSelect(account.accountKey)
                                      }
                                    />
                                    <Label
                                      htmlFor={controlId}
                                      className="flex flex-1 cursor-pointer items-center gap-3 font-medium"
                                    >
                                      <AccountMark
                                        className="size-8"
                                        account={account}
                                        label={
                                          account.accountName ?? t("unknown")
                                        }
                                      />
                                      {account.accountName ?? t("unknown")}
                                    </Label>
                                  </div>
                                );
                              })}
                            </div>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <Button
                      type="submit"
                      loading={isSubmitting}
                      disabled={isSubmitting}
                      form="select-budget-account-modal"
                      className="flex justify-self-end"
                    >
                      {t("save")}
                    </Button>
                  </form>
                </Form>
              </div>
            </>
          )}

          {hasAccounts && !showAddAccount ? (
            <>
              <Separator />
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowAddAccount(true)}
              >
                <Plus className="size-4" aria-hidden="true" />
                {t("add-new-account")}
              </Button>
            </>
          ) : (
            <>
              <Separator />

              <div className="space-y-4">
                <Heading variant="h3" className="text-lg font-semibold">
                  {t("add-new-account")}
                </Heading>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <Button
                    className="flex h-full flex-1 flex-col items-center justify-start gap-4 p-4 whitespace-normal"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddSyncAccountClick();
                    }}
                  >
                    <div className="bg-background text-primary rounded-full p-2">
                      <Link />
                    </div>
                    <Heading
                      variant="h3"
                      className="text-primary-foreground text-lg"
                    >
                      {t("linked")}
                    </Heading>
                    <Text
                      variant="smallText"
                      className="text-primary-foreground"
                    >
                      {t("add-linked-account-description")}
                    </Text>
                  </Button>
                  <Button
                    className="flex h-full flex-1 flex-col items-center justify-start gap-4 p-4 whitespace-normal"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddOfflineAccountClick();
                    }}
                  >
                    <div className="bg-primary rounded-full p-2 text-white">
                      <Unlink />
                    </div>
                    <Heading variant="h3" className="text-lg">
                      {t("unlinked")}
                    </Heading>
                    <Text variant="smallText">
                      {t("add-unlinked-account-description")}
                    </Text>
                  </Button>
                </div>
                <Accordion
                  type="single"
                  collapsible
                  className="bg-background/80 mt-4 rounded-lg border px-3"
                >
                  <AccordionItem
                    value="open-banking-info"
                    className="border-b-0"
                  >
                    <AccordionTrigger className="text-left text-sm font-semibold">
                      {t("faq-open-banking-title")}
                    </AccordionTrigger>
                    <AccordionContent className="text-foreground text-left">
                      <div className="space-y-3">
                        <OpenBankingNotice />
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </div>
            </>
          )}
        </div>
      )}
    </DrawerDialog>
  );
};

export default BudgetAccountSelectModal;
