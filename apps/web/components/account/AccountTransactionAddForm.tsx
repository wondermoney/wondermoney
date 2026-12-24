"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ComboBox, ComboBoxForm } from "@/components/ui/combobox";
import { ComboboxCreatable } from "@/components/ui/combobox-creatable";
import DatePicker from "@/components/ui/DatePicker";
import {
  Form,
  FormContent,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import { MoneyInput, type SettledSum } from "@/components/ui/MoneyInput";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Text } from "@/components/ui/Typography";
import {
  createTransactionFormSchema,
  type TransactionFormValues,
  withChargedAmount,
} from "@/lib/account/transaction-form-schema";
import { createNewMerchantSelection } from "@/lib/account/transaction-merchant";
import { transactionTemplatePrefill } from "@/lib/account/transaction-template";
import useAccounts, { Account } from "@/lib/api/account/useAccounts";
import { TransactionOCRInfo } from "@/lib/api/account/useCreateTransactionOcr";
import useTransactionMerchants from "@/lib/api/account/useTransactionMerchants";
import useConfigs from "@/lib/api/configs/useConfigs";
import type { TransactionTemplate } from "@/lib/api/transaction-template/useTransactionTemplates";
import { cn } from "@/lib/utils";
import {
  buildCurrencyOptions,
  CURRENCY_TRIGGER_CLASS,
} from "@/lib/utils/currency-field";
import { getCurrencySymbol } from "@/lib/utils/currencySymbol";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

import { CategoryComboBoxForm } from "../CategoryComboBoxForm";
import { TagPicker } from "../tags/TagPicker";
import { TransactionTemplateDialog } from "./TransactionTemplateDialog";
import { TransactionTemplatesMenu } from "./TransactionTemplatesMenu";

/** The day a receipt was read as, in local time: the API pins one with no time to noon UTC. */
const receiptDate = (value: Date | string) =>
  transactionDisplayDate(new Date(value).toISOString().slice(0, 10));

const currencyCodeOf = (
  currencies: { code: string; currencyKey: number }[] | undefined,
  currencyId: string | undefined,
) =>
  currencies?.find(
    (currency) => currency.currencyKey.toString() === currencyId,
  )?.code;

interface AccountTransactionAddFormProps {
  accounts: Account[];
  /** The currencies no exchange rate joins, once the server has said so: ask what was charged. */
  chargeRequired?: { accountCurrency: string; transactionCurrency: string };
  ocrData?: TransactionOCRInfo;
  onSubmit: (data: TransactionFormValues) => void;
}

const AccountTransactionAddForm: React.FC<AccountTransactionAddFormProps> = ({
  accounts,
  chargeRequired,
  ocrData,
  onSubmit,
}) => {
  const t = useTranslations();
  const locale = useLocale();
  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs();
  const { data: accountsData, isLoading: isLoadingAccountsData } =
    useAccounts();
  const selectableAccounts = accountsData?.accounts ?? accounts;
  const currencies = configsData?.currencies;
  const formSchema = useMemo(
    () =>
      createTransactionFormSchema(t, locale, {
        ofAccount: (accountId) =>
          selectableAccounts.find(
            (account) => account.accountKey.toString() === accountId,
          )?.currencyKey.code,
        ofCurrency: (currencyId) => currencyCodeOf(currencies, currencyId),
      }),
    [t, locale, selectableAccounts, currencies],
  );
  const defaultAccountId =
    accounts.length === 1 ? accounts[0].accountKey.toString() : "";
  const autoSelectedAccountIdRef = useRef<string | undefined>(
    defaultAccountId || undefined,
  );

  // These two fields come and go while the form keeps their amounts.
  const originalSum = useState<SettledSum | null>(null);
  const chargedSum = useState<SettledSum | null>(null);

  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: {
      accountId: defaultAccountId,
      transactionDate: ocrData?.transactionDate
        ? receiptDate(ocrData.transactionDate)
        : new Date(),
      settlementAmount: ocrData?.settlementAmount
        ? Number(ocrData.settlementAmount)
        : undefined,
      settlementCurrencyId: ocrData?.settlementCurrencyId
        ? String(ocrData.settlementCurrencyId)
        : "151",
      transactionMerchantId: ocrData?.transactionMerchantId
        ? String(ocrData.transactionMerchantId)
        : ocrData?.transactionMerchantName
          ? `[NewMerchant]-${ocrData.transactionMerchantName}`
          : undefined,
      transactionMerchantName: ocrData?.transactionMerchantName ?? "",
      chargedAmount: undefined,
      hasOriginalAmount: false,
      originalAmount: undefined,
      originalCurrencyId: undefined,
      exchangeRate: undefined,
      description: "",
      notes: "",
      categoryId: undefined,
      tagIds: [],
    },
  });

  const { control, register, handleSubmit, resetField, setValue, getValues } =
    form;

  useEffect(() => {
    register("settlementCurrencyId");
    register("originalCurrencyId");
  }, [register]);

  const selectedAccount = useWatch({ control, name: "accountId" });
  const selectedCurrency = useWatch({
    control,
    name: "settlementCurrencyId",
  });
  const selectedOriginalCurrency = useWatch({
    control,
    name: "originalCurrencyId",
  });
  const isOriginalAmountChecked = useWatch({
    control,
    name: "hasOriginalAmount",
  });

  const [hasOwnCurrency, setHasOwnCurrency] = useState(
    !!ocrData?.settlementCurrencyId,
  );
  const [isOtherDetailsOpen, setIsOtherDetailsOpen] = useState(false);
  const [isTemplateDialogOpen, setIsTemplateDialogOpen] = useState(false);
  const [newMerchantNames, setNewMerchantNames] = useState<string[]>([]);
  const [merchantSearch, setMerchantSearch] = useState("");
  const [debouncedMerchantSearch, setDebouncedMerchantSearch] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedMerchantSearch(merchantSearch);
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [merchantSearch]);

  const {
    data: transactionMerchantsData,
    isLoading: isLoadingTransactionMerchants,
  } = useTransactionMerchants({
    limit: 20,
    search: debouncedMerchantSearch || undefined,
  });

  const accountsOptions = selectableAccounts.map((account) => ({
    label: account.accountName ?? t("unknown"),
    value: account.accountKey.toString(),
  }));

  useEffect(() => {
    const onlyAccountId =
      accounts.length === 1
        ? accounts[0].accountKey.toString()
        : selectableAccounts.length === 1
          ? selectableAccounts[0].accountKey.toString()
          : undefined;
    const currentAccountId = getValues("accountId");
    const currentAccountIsAvailable = selectableAccounts.some(
      (account) => account.accountKey.toString() === currentAccountId,
    );

    if (onlyAccountId) {
      if (
        !currentAccountId ||
        currentAccountId === autoSelectedAccountIdRef.current ||
        !currentAccountIsAvailable
      ) {
        setValue("accountId", onlyAccountId);
        autoSelectedAccountIdRef.current = onlyAccountId;
      }
      return;
    }

    if (
      autoSelectedAccountIdRef.current &&
      currentAccountId === autoSelectedAccountIdRef.current
    ) {
      setValue("accountId", "");
    }

    autoSelectedAccountIdRef.current = undefined;
  }, [accounts, selectableAccounts, getValues, setValue]);
  const transactionMerchantsOptions =
    transactionMerchantsData?.transactionMerchants
      .map((transactionMerchant) => ({
        label: transactionMerchant.name,
        value: transactionMerchant.transactionMerchantKey.toString(),
      }))
      .concat(
        newMerchantNames.map((merchantName) => ({
          label: merchantName,
          value: `[NewMerchant]-${merchantName}`,
        })),
      )
      .concat(
        !ocrData?.transactionMerchantId && !!ocrData?.transactionMerchantName
          ? [
              {
                label: ocrData.transactionMerchantName,
                value: `[NewMerchant]-${ocrData.transactionMerchantName}`,
              },
            ]
          : [],
      );

  const transactionTypesOptions = configsData?.transactionTypes.map(
    (transactionType) => ({
      label: t(`transaction-type-${transactionType.name}` as any),
      value: transactionType.transactionTypeKey.toString(),
    }),
  );

  /**
   * Choosing a template only fills the form; the person still reviews and submits it. The date
   * is today, and an account it names is used only while that account is still selectable.
   */
  const applyTemplate = (template: TransactionTemplate) => {
    const prefill = transactionTemplatePrefill(
      template,
      configsData?.transactionTypes ?? [],
    );
    if (
      prefill.accountId &&
      selectableAccounts.some(
        (account) => account.accountKey.toString() === prefill.accountId,
      )
    ) {
      setValue("accountId", prefill.accountId);
    }
    // A template names no currency: its amount is in the account's.
    setHasOwnCurrency(false);
    setValue("transactionDate", prefill.transactionDate);
    if (prefill.settlementAmount === undefined) {
      resetField("settlementAmount");
    } else {
      setValue("settlementAmount", prefill.settlementAmount);
    }
    setValue("description", prefill.description);
    setValue("notes", prefill.notes);
    setValue("categoryId", prefill.categoryId);
    setValue("transactionMerchantId", prefill.transactionMerchantId ?? "");
    setValue("transactionMerchantName", prefill.transactionMerchantName);
    if (prefill.transactionTypeId) {
      setValue("transactionTypeId", prefill.transactionTypeId);
    }
    setValue("hasOriginalAmount", false);
    setValue("originalAmount", undefined);
    setValue("originalCurrencyId", undefined);
    setValue("exchangeRate", undefined);
  };

  const currenciesOptions = configsData?.currencies.map((currency) => ({
    shortLabel: getCurrencySymbol(currency.code),
    label: `${currency.code} (${currency.description})`,
    value: currency.currencyKey.toString(),
    keywords: [currency.code, currency.description],
  }));

  const formAccount = selectableAccounts.find(
    (account) => account.accountKey.toString() === selectedAccount,
  );
  const accountCurrency = configsData?.currencies.find(
    (currency) => currency.code === formAccount?.currencyKey.code,
  );
  const defaultCurrencyId = (
    accountCurrency ??
    configsData?.currencies.find((currency) => currency.code === "EUR")
  )?.currencyKey.toString();

  // The amount is in the account's currency unless the receipt or the person says otherwise.
  useEffect(() => {
    if (hasOwnCurrency || !defaultCurrencyId) return;
    setValue("settlementCurrencyId", defaultCurrencyId);
  }, [hasOwnCurrency, defaultCurrencyId, setValue]);

  const isCurrencyUnread =
    !!ocrData && !ocrData.settlementCurrencyId && !hasOwnCurrency;
  // Asked only while the entry is still in the two currencies the server found no rate for.
  const chargedCurrency =
    chargeRequired &&
    accountCurrency?.code === chargeRequired.accountCurrency &&
    currencyCodeOf(currencies, selectedCurrency) ===
      chargeRequired.transactionCurrency
      ? accountCurrency
      : undefined;

  const submit = (values: TransactionFormValues) => {
    if (!chargedCurrency) {
      onSubmit({ ...values, chargedAmount: undefined });
      return;
    }
    if (values.chargedAmount === undefined) {
      form.setError(
        "chargedAmount",
        { message: t("invalid-amount") },
        { shouldFocus: true },
      );
      return;
    }
    onSubmit(withChargedAmount(values, chargedCurrency.currencyKey.toString()));
  };

  return (
    <>
      <Form {...form}>
        <FormContent
          className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-4"
          onSubmit={handleSubmit(submit)}
          id="add-account-transaction-form"
        >
          {!ocrData ? (
            <div className="col-span-2 flex flex-wrap items-center gap-2">
              <TransactionTemplatesMenu
                onCreate={() => setIsTemplateDialogOpen(true)}
                onSelect={applyTemplate}
              />
            </div>
          ) : null}
          <FormField
            control={control}
            name="accountId"
            rules={{ required: true }}
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("account")}</FormLabel>
                <ComboBoxForm
                  field={field}
                  onSelect={(opt) => {
                    setValue(field.name, opt?.value || "");
                  }}
                  placeholder={t("transaction-account-placeholder")}
                  options={accountsOptions}
                />
                <FormMessage />
              </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="transactionDate"
          rules={{ required: true }}
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("date")}</FormLabel>
              <DatePicker
                form
                inModal
                onSelect={field.onChange}
                value={field.value}
                placeholder={t("transaction-date")}
                disabled={{ after: new Date() }}
              />
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name="description"
          render={({ field }) => (
            <FormItem className="col-span-2">
              <FormLabel>{t("description")}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder={t("transaction-description-placeholder")}
                  className="w-full"
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="transactionTypeId"
          rules={{ required: true }}
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("transaction-type")}</FormLabel>
              <ComboBoxForm
                field={field}
                onSelect={(opt) => {
                  setValue(field.name, opt?.value || "");
                }}
                placeholder={t("transaction-type-placeholder")}
                options={transactionTypesOptions}
              />
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="transactionMerchantId"
          rules={{ required: true }}
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("transaction-merchant")}</FormLabel>
              <ComboboxCreatable
                form={true}
                required
                selected={field.value}
                onChange={(value) => {
                  setValue(field.name, value as string);
                }}
                onCreate={(value) => {
                  const merchant = createNewMerchantSelection(value);

                  if (!merchant) return;

                  setNewMerchantNames([...newMerchantNames, merchant.name]);
                  setValue("transactionMerchantId", merchant.id);
                  setValue("transactionMerchantName", merchant.name);
                }}
                createLabel={(value) =>
                  t("create-merchant", { merchant: value })
                }
                createEmptyHint={t("type-merchant-name-to-create")}
                onQueryChange={setMerchantSearch}
                placeholder={t("transaction-merchant-placeholder")}
                options={transactionMerchantsOptions}
              />
              <FormMessage role="alert" />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="settlementAmount"
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("settlement-amount")}</FormLabel>
              <FormControl>
                <MoneyInput
                  type="tel"
                  step="0.01"
                  min="0"
                  {...field}
                  onEvaluated={field.onChange}
                  amountCurrency={currencyCodeOf(currencies, selectedCurrency)}
                  currencySlot={
                    <ComboBoxForm
                      triggerClassName={CURRENCY_TRIGGER_CLASS}
                      field={{ value: selectedCurrency }}
                      onSelect={(opt) => {
                        setHasOwnCurrency(!!opt);
                        setValue(
                          "settlementCurrencyId",
                          opt?.value ?? defaultCurrencyId ?? "",
                        );
                      }}
                      placeholder={t("currency")}
                      options={buildCurrencyOptions(configsData?.currencies)}
                    />
                  }
                />
              </FormControl>
              {isCurrencyUnread ? (
                <FormDescription className="mt-2">
                  {t("receipt-currency-unread")}
                </FormDescription>
              ) : null}
              <FormMessage role="alert" />
            </FormItem>
          )}
        />
        {chargedCurrency && chargeRequired ? (
          <FormField
            control={form.control}
            name="chargedAmount"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>
                  {t("transaction-charged-amount", {
                    currency: chargedCurrency.code,
                  })}
                </FormLabel>
                <FormControl>
                  <MoneyInput
                    type="tel"
                    step="0.01"
                    min="0"
                    autoFocus
                    {...field}
                    onEvaluated={field.onChange}
                    amountCurrency={chargedCurrency.code}
                    settledSumState={chargedSum}
                  />
                </FormControl>
                <FormDescription className="mt-2">
                  {t("transaction-charged-amount-help", {
                    account: chargedCurrency.code,
                    currency: chargeRequired.transactionCurrency,
                  })}
                </FormDescription>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
        ) : null}
        <FormField
          control={control}
          name="categoryId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("category")}</FormLabel>
              <CategoryComboBoxForm
                categories={configsData?.categories || []}
                field={{ value: field.value }}
                onSelect={(value) => {
                  field.onChange(value);
                }}
              />
              <FormMessage />
            </FormItem>
          )}
        />
        {/* Tags only on manual entry: the receipt-confirmation endpoint takes
            no tags, so offering them there would drop them silently. */}
        {!ocrData ? (
          <FormField
            control={control}
            name="tagIds"
            render={({ field }) => (
              <FormItem className="col-span-2">
                <FormLabel>{t("transactionTags.label")}</FormLabel>
                <TagPicker
                  value={field.value ?? []}
                  onChange={(tagKeys) => field.onChange(tagKeys)}
                />
                <FormMessage />
              </FormItem>
            )}
          />
        ) : null}
        <Collapsible
          open={isOtherDetailsOpen}
          onOpenChange={() => setIsOtherDetailsOpen(!isOtherDetailsOpen)}
          defaultOpen={isOtherDetailsOpen}
          className="col-span-2"
        >
          <CollapsibleTrigger asChild>
            <button type="button" className="text-left">
              <ChevronRight
                className={cn(
                  isOtherDetailsOpen ? "rotate-90" : "",
                  "text-foreground mr-2 inline-block h-5 w-5 shrink-0 transform transition-transform motion-reduce:transition-none",
                )}
                aria-hidden="true"
              />
              <Text variant="smallText">{t("other-details")}</Text>
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent asChild className="px-2 pt-2">
            <div className="mb-1 flex flex-col gap-4">
              <FormField
                control={form.control}
                name="hasOriginalAmount"
                render={({ field }) => (
                  <div className="flex flex-row items-center gap-2">
                    <Switch
                      id="original-amount"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                    <Label htmlFor="original-amount">
                      {t("original-currency-amount")}
                    </Label>
                  </div>
                )}
              />
              {isOriginalAmountChecked && (
                <FormField
                  control={form.control}
                  name="originalAmount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("original-amount")}</FormLabel>
                      <FormControl>
                        <MoneyInput
                          type="tel"
                          step="0.01"
                          min="0"
                          {...field}
                          onEvaluated={field.onChange}
                          amountCurrency={currencyCodeOf(
                            currencies,
                            selectedOriginalCurrency,
                          )}
                          settledSumState={originalSum}
                          currencySlot={
                            <ComboBoxForm
                              triggerClassName={CURRENCY_TRIGGER_CLASS}
                              field={{ value: selectedOriginalCurrency }}
                              onSelect={(opt) => {
                                form.setValue(
                                  "originalCurrencyId",
                                  opt?.value || "",
                                );
                              }}
                              placeholder={t("currency")}
                              options={buildCurrencyOptions(
                                configsData?.currencies.filter(
                                  (currency) =>
                                    currency.currencyKey.toString() !==
                                    selectedCurrency,
                                ),
                              )}
                            />
                          }
                        />
                      </FormControl>
                      <FormMessage role="alert" />
                    </FormItem>
                  )}
                />
              )}
              {isOriginalAmountChecked && (
                <FormField
                  control={form.control}
                  name="exchangeRate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("exchange-rate")}</FormLabel>
                      <FormControl>
                        <Input
                          type="tel"
                          step="0.0001"
                          min="0"
                          placeholder={t("exchange-rate-placeholder")}
                          {...field}
                          value={field.value || ""}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("notes")}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t("transaction-notes-placeholder")}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </CollapsibleContent>
        </Collapsible>
        </FormContent>
      </Form>
      {isTemplateDialogOpen ? (
        <TransactionTemplateDialog
          open
          onOpenChange={setIsTemplateDialogOpen}
        />
      ) : null}
    </>
  );
};

export default AccountTransactionAddForm;
