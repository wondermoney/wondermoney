"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useRef } from "react";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { createOfflineAccountFormSchema } from "@/lib/account/offline-account-form";
import {
  completeOfflineAccountCreation,
  findCreatedAccount,
} from "@/lib/account/offline-account-success";
import type {
  Account,
  GetAccountsResponse,
} from "@/lib/api/account/useAccounts";
import useAccountTypes, {
  accountTypeTranslationKey,
} from "@/lib/api/account/useAccountTypes";
import useCreateOfflineAccount from "@/lib/api/account/useCreateOfflineAccount";
import useConfigs from "@/lib/api/configs/useConfigs";
import { isSaveUnconfirmedError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import {
  buildCurrencyOptions,
  CURRENCY_TRIGGER_CLASS,
} from "@/lib/utils/currency-field";

import { Button } from "../ui/button";
import { ComboBoxForm } from "../ui/combobox";
import { VirtualizedCombobox } from "../ui/combobox-virtualized";
import { DrawerDialog } from "../ui/dialog-responsive";
import { Input } from "../ui/input";
import { MoneyInput } from "../ui/MoneyInput";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";

interface AccountAddOfflineModalProps {
  isOpen: boolean;
  quickAdd?: boolean;
  closeModal: () => void;
  onCancel?: () => void;
  /**
   * Runs once the account exists and the list holds it. `account` is the one just created, read
   * from the refreshed account list; null when the list cannot tell which one it is.
   */
  onSuccess?: (account: Account | null) => void | Promise<void>;
}

type FormSchema = z.infer<ReturnType<typeof createOfflineAccountFormSchema>>;

const AccountAddOfflineModal = ({
  isOpen,
  quickAdd = false,
  closeModal,
  onCancel,
  onSuccess,
}: AccountAddOfflineModalProps) => {
  const t = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();
  const locale = useLocale();
  const formSchema = useMemo(
    () => createOfflineAccountFormSchema(t, locale, quickAdd),
    [t, locale, quickAdd],
  );
  const methods = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: {
      currencyId: "151",
      name: t("my-account"),
      currentBalance: "",
      financialInstitutionId: undefined,
      accountTypeId: undefined,
    },
  });
  const {
    handleSubmit,
    formState: { isSubmitting },
    reset,
    setError,
    clearErrors,
  } = methods;
  const currencyValue = useWatch({
    name: "currencyId",
    control: methods.control,
  });

  const queryClient = useQueryClient();
  const createOfflineAccountMutation = useCreateOfflineAccount();
  const accountsBefore = useRef<GetAccountsResponse["accounts"]>(undefined);

  const onSubmit: SubmitHandler<FormSchema> = async (data) => {
    clearErrors("root");
    // The create answers no body: the new account is the one the list did not have before. Read
    // since a lost answer, the list may have it already.
    if (!isSaveUnconfirmedError(createOfflineAccountMutation.error))
      accountsBefore.current = queryClient.getQueryData<GetAccountsResponse>([
        "accounts",
      ])?.accounts;
    const accountData = {
      ...data,
      financialInstitutionId: data.financialInstitutionId,
    };
    try {
      await createOfflineAccountMutation.mutateAsync(accountData, {
        // The hook has refetched the accounts by now; the new one is in the list.
        onSuccess: async () => {
          await completeOfflineAccountCreation({
            closeModal,
            resetForm: reset,
            notifySuccess: () =>
              toast.success(t("toast-create-account-success")),
            onSuccess: () =>
              onSuccess?.(
                findCreatedAccount(
                  accountsBefore.current,
                  queryClient.getQueryData<GetAccountsResponse>(["accounts"])
                    ?.accounts,
                ),
              ),
          });
        },
        onError: (error) => {
          if (isSaveUnconfirmedError(error)) return;
          if (notifyIfRateLimited(error)) return;
          setError("root", {
            type: "server",
            message: t("toast-create-account-error"),
          });
          toast.error(t("toast-create-account-error"));
        },
      });
    } catch {
      // mutateAsync rejects after onError; keep the dialog open with values preserved.
    }
  };

  const { data: configsData } = useConfigs();
  const { data: accountTypesData } = useAccountTypes();

  const onOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      closeModal();
      onCancel?.();
    }
  };

  return (
    <DrawerDialog
      mobileForm="single-action"
      open={isOpen}
      onOpenChange={onOpenChange}
      title={t("account-details")}
      description={t("account-details-description")}
      footer={
        <Button
          type="submit"
          loading={isSubmitting}
          disabled={isSubmitting}
          form="add-offline-modal"
        >
          {t("add-account")}
        </Button>
      }
    >
      <Form {...methods}>
        <form
          className="w-full space-y-6"
          onSubmit={(event) => void handleSubmit(onSubmit)(event)}
          id="add-offline-modal"
        >
          <FormField
            control={methods.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("name")}</FormLabel>
                <FormControl>
                  <Input
                    placeholder={t("account-name-placeholder")}
                    maxLength={100}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={methods.control}
            name="financialInstitutionId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("financial-institution")}</FormLabel>
                <FormControl>
                  {configsData?.financialInstitutions && (
                    <VirtualizedCombobox
                      // name={field.name}
                      // ref={field.ref}
                      onSelectOption={(value) => {
                        field.onChange(value);
                      }}
                      searchPlaceholder={t("search-financial-institution")}
                      options={configsData?.financialInstitutions.map(
                        (accountFinancialInstitution) => ({
                          value:
                            accountFinancialInstitution.accountFinancialInstitutionKey.toString(),
                          label: accountFinancialInstitution.displayName,
                          icon: accountFinancialInstitution.logoUrl,
                        }),
                      )}
                    />
                  )}
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={methods.control}
            name="accountTypeId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("account-type")}</FormLabel>
                <Select
                  value={
                    field.value !== undefined ? String(field.value) : undefined
                  }
                  onValueChange={(value) => field.onChange(Number(value))}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue
                        placeholder={t("account-type-placeholder")}
                      />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {accountTypesData?.accountTypes.map((accountType) => (
                      <SelectItem
                        key={accountType.accountTypeKey}
                        value={String(accountType.accountTypeKey)}
                      >
                        {t(accountTypeTranslationKey(accountType.description))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={methods.control}
            name="currentBalance"
            render={({ field }) => (
              <FormItem>
                <FormLabel required={!quickAdd}>
                  {t("current-balance")}
                </FormLabel>
                <FormControl>
                  <MoneyInput
                    type="tel"
                    step="0.01"
                    {...field}
                    currencySlot={
                      <ComboBoxForm
                        triggerClassName={CURRENCY_TRIGGER_CLASS}
                        field={{ value: currencyValue }}
                        onSelect={(opt) => {
                          methods.setValue("currencyId", opt?.value || "");
                        }}
                        placeholder={t("currency")}
                        options={buildCurrencyOptions(configsData?.currencies)}
                      />
                    }
                  />
                </FormControl>
                <FormDescription>
                  {t(
                    quickAdd
                      ? "opening-balance-optional-hint"
                      : "current-balance-debt-hint",
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          {methods.formState.errors.root?.message ? (
            <p className="text-destructive-text text-sm" role="alert">
              {methods.formState.errors.root.message}
            </p>
          ) : null}
        </form>
      </Form>
    </DrawerDialog>
  );
};

export default AccountAddOfflineModal;
