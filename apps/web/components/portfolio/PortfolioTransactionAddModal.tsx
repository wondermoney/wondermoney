"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { tradeDateOfDay } from "@wondermoney/shared/trade-date";
import { Download, Plus } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import DatePicker from "@/components/ui/DatePicker";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import useConfigs from "@/lib/api/configs/useConfigs";
import {
  API_ERROR_CODE,
  getApiErrorCode,
  getApiErrorMessage,
  isDemoReadOnlyError,
  isSaveUnconfirmedError,
} from "@/lib/api/errors";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import useCreatePortfolioTransaction from "@/lib/api/portfolio/useCreatePortfolioTransaction";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import {
  describeListing,
  type TickerAutocompleteItem,
} from "@/lib/hooks/use-ticker-autocomplete";
import { validateTradeAmounts } from "@/lib/portfolio/transaction-amounts";
import { buildCurrencyOptions } from "@/lib/utils/currency-field";
import {
  formatLocaleNumberInput,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "@/lib/utils/number";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { MoneyInput } from "../ui/MoneyInput";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";
import { Spinner } from "../ui/Spinner";
import { Switch } from "../ui/switch";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { Textarea } from "../ui/textarea";
import TickerAutoComplete from "../ui/TickerAutoComplete";
import { CertificadoAforroSeriesPicker } from "./CertificadoAforroSeriesPicker";
import {
  RedemptionAmountField,
  useRedemptionAmount,
} from "./RedemptionAmountField";

interface PortfolioTransactionAddModalProps {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  defaultPortfolioId?: string;
  importHref?: string;
  onImportTransactions?: () => void;
  trigger?: React.ReactNode;
}

const createFormSchema = (t: (key: string) => string, locale: string) =>
  z
    .object({
      portfolioId: z.string().min(1, t("invalid-portfolio")),
      transactionDate: z.date(t("invalid-date")),
      financialTransactionTypeId: z.string().min(1, t("invalid-type")),
      brokerId: z.string().optional(),
      assetKind: z.enum(["ticker", "certificado-aforro"]).default("ticker"),
      // Undefined until a ticker is picked, which `min` never sees.
      assetSymbol: z
        .string(t("invalid-ticker"))
        .trim()
        .min(1, t("invalid-ticker")),
      taxExempt: z.boolean().optional(),
      quantity: zLocaleNumber(locale, t("invalid-amount")),
      unitPrice: zLocaleNumber(locale, t("invalid-amount")),
      amountReceived: zOptionalLocaleNumber(locale, t("invalid-amount"))
        .refine((value) => value === undefined || value > 0, t("invalid-amount"))
        .optional(),
      settlementCurrencyId: z.string(),
      feeAmount: zOptionalLocaleNumber(locale, t("invalid-amount")).optional(),
      feeCurrencyId: z.string().optional(),
      originalUnitPrice: zOptionalLocaleNumber(
        locale,
        t("invalid-amount"),
      ).optional(),
      originalCurrencyId: z.string().optional(),
      notes: z.string().optional(),
      hasFees: z.boolean().default(false),
      addOriginalCurrency: z.boolean().default(false),
    })
    .superRefine(validateTradeAmounts(t));

type FormSchema = ReturnType<typeof createFormSchema>;
type FormProps = z.infer<FormSchema>;
export type FormInput = z.input<FormSchema>;
type FormOutput = z.output<FormSchema>;

function getPortfolioTransactionAddDefaultValues(
  defaultPortfolioId?: string,
  now = new Date(),
): Partial<FormInput> {
  return {
    portfolioId: defaultPortfolioId ?? "",
    transactionDate: now,
    // An empty string, not undefined: the Radix Select is controlled from the
    // first render, so picking a type does not flip it uncontrolled->controlled.
    financialTransactionTypeId: "",
    assetKind: "ticker",
    hasFees: false,
    addOriginalCurrency: false,
    settlementCurrencyId: "151",
  };
}

const PortfolioTransactionAddModal: React.FC<
  PortfolioTransactionAddModalProps
> = ({
  isOpen,
  setOpen,
  defaultPortfolioId,
  importHref,
  onImportTransactions,
  trigger,
}) => {
  const t = useTranslations();
  const canImport = useConfirmedFeature((features) => features.fileStorage);
  const notifyIfRateLimited = useRateLimitToast();
  const locale = useLocale();
  const formSchema = useMemo(() => createFormSchema(t, locale), [t, locale]);

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs();
  const { data: portfoliosData, isLoading: isLoadingPortfoliosData } =
    usePortfolios();
  const onlyPortfolioId =
    portfoliosData?.portfolios.length === 1
      ? portfoliosData.portfolios[0].portfolioKey.toString()
      : undefined;
  const effectiveDefaultPortfolioId = defaultPortfolioId ?? onlyPortfolioId;
  const [pickedListing, setPickedListing] = useState<TickerAutocompleteItem>();
  const autoSelectedPortfolioIdRef = useRef<string | undefined>(
    defaultPortfolioId ? undefined : onlyPortfolioId,
  );

  const getDefaultValues = () =>
    getPortfolioTransactionAddDefaultValues(effectiveDefaultPortfolioId);

  const methods = useForm<FormInput, undefined, FormOutput>({
    resolver: zodResolver(formSchema),
    defaultValues: getDefaultValues(),
  });
  const {
    control,
    handleSubmit,
    getValues,
    reset,
    setError,
    setValue,
    formState: { isSubmitting },
  } = methods;

  // Sync defaults when they change after mount (e.g. data load or portfolio creation)
  useEffect(() => {
    const currentPortfolioId = getValues("portfolioId");
    const currentPortfolioIsAvailable = portfoliosData?.portfolios.some(
      (portfolio) => portfolio.portfolioKey.toString() === currentPortfolioId,
    );

    if (defaultPortfolioId) {
      if (
        currentPortfolioId !== defaultPortfolioId &&
        (!currentPortfolioId ||
          currentPortfolioId === autoSelectedPortfolioIdRef.current ||
          !currentPortfolioIsAvailable)
      ) {
        setValue("portfolioId", defaultPortfolioId);
      }
      autoSelectedPortfolioIdRef.current = undefined;
      return;
    }

    if (onlyPortfolioId) {
      if (
        currentPortfolioId !== onlyPortfolioId &&
        (!currentPortfolioId ||
          currentPortfolioId === autoSelectedPortfolioIdRef.current ||
          !currentPortfolioIsAvailable)
      ) {
        setValue("portfolioId", onlyPortfolioId);
        autoSelectedPortfolioIdRef.current = onlyPortfolioId;
      }
      return;
    }

    if (
      autoSelectedPortfolioIdRef.current &&
      currentPortfolioId === autoSelectedPortfolioIdRef.current
    ) {
      setValue("portfolioId", "");
    }

    autoSelectedPortfolioIdRef.current = undefined;
  }, [
    defaultPortfolioId,
    getValues,
    onlyPortfolioId,
    portfoliosData?.portfolios,
    setValue,
  ]);

  const enableFees = useWatch({ control, name: "hasFees" });
  const enableOriginalCurrency = useWatch({
    control,
    name: "addOriginalCurrency",
  });

  const assetKind = useWatch({ control, name: "assetKind" });
  const transactionTypeId = useWatch({
    control,
    name: "financialTransactionTypeId",
  });
  const isDividend =
    configsData?.financialTransactionTypes.some(
      (type) =>
        type.financialTransactionTypeKey.toString() === transactionTypeId &&
        type.name === "DIVIDEND",
    ) ?? false;
  const isRedemption =
    assetKind === "certificado-aforro" &&
    (configsData?.financialTransactionTypes.some(
      (type) =>
        type.financialTransactionTypeKey.toString() === transactionTypeId &&
        type.name === "SELL",
    ) ??
      false);
  const [portfolioId, transactionDate, assetSymbol, principal] = useWatch({
    control,
    name: ["portfolioId", "transactionDate", "assetSymbol", "quantity"],
  });
  const redemption = useRedemptionAmount({
    assetSymbol: assetSymbol ?? "",
    enabled: isRedemption,
    fill: useCallback(
      (value: string) => setValue("amountReceived", value),
      [setValue],
    ),
    portfolioId: Number(portfolioId),
    principal,
    transactionDate: transactionDate
      ? tradeDateOfDay(transactionDate).toISOString()
      : undefined,
  });
  const [settlementCurrencyId, feeCurrencyId, originalCurrencyId] = useWatch({
    control,
    name: ["settlementCurrencyId", "feeCurrencyId", "originalCurrencyId"],
  });

  // Reset the shared assetSymbol/taxExempt fields whenever the asset kind
  // toggles, so switching modes never submits a stale value left over from
  // the other mode. Also force unitPrice to 1 and settlementCurrencyId to
  // EUR for CA subscriptions, where "unit price" has no meaning (the
  // quantity field carries the principal) and the certificate is always
  // EUR-nominal — otherwise a currency picked before switching into CA mode
  // (or leaving CA mode with unitPrice still forced to 1) would silently
  // leak into the submitted transaction.
  useEffect(() => {
    setValue("assetSymbol", "");
    setValue("taxExempt", undefined);
    if (assetKind === "certificado-aforro") {
      setValue("unitPrice", 1);
      setValue("settlementCurrencyId", "151");
    } else {
      setValue("unitPrice", "");
    }
  }, [assetKind, setValue]);

  const cleanupModalState = () => {
    reset(getDefaultValues());
  };

  const closeModal = () => {
    cleanupModalState();
    setOpen(false);
  };

  const selectableTransactionTypes = configsData?.financialTransactionTypes;
  const createTransactionMutation = useCreatePortfolioTransaction();

  const onSubmit: SubmitHandler<FormProps> = async (data) => {
    // assetKind, hasFees and addOriginalCurrency are UI-only fields that
    // drive conditional rendering in this form — none of them are part of
    // the transaction-creation API contract, so they must never reach the
    // mutation body.
    const {
      assetKind: submittedAssetKind,
      hasFees,
      addOriginalCurrency,
      ...postData
    } = {
      ...data,
      brokerId: data.brokerId ? Number.parseInt(data.brokerId, 10) : undefined,
      transactionDate: tradeDateOfDay(data.transactionDate),
    };

    if (!hasFees) {
      delete postData.feeAmount;
      delete postData.feeCurrencyId;
    }
    if (!addOriginalCurrency) {
      delete postData.originalUnitPrice;
      delete postData.originalCurrencyId;
    }
    if (submittedAssetKind !== "certificado-aforro") {
      delete postData.taxExempt;
    }
    if (!isRedemption) {
      delete postData.amountReceived;
    }

    try {
      await createTransactionMutation.mutateAsync(postData, {
        onSuccess: async () => {
          closeModal();
          toast.success(t("toast-portfolio-add-transaction-success"), {
            duration: 9000,
          });
          // useCreatePortfolioTransaction's own onSuccess already invalidates
          // every portfolio-detail/dashboard/holdings/metrics/net-worth key
          // via the shared getPortfolioTransactionMutationInvalidationKeys()
          // list (both onSuccess handlers run on every mutation). Repeating
          // a second, hand-picked list here would double the number of
          // simultaneous refetches fired on save for no extra coverage —
          // an ad hoc query-key array this file's own conventions warn
          // against (see lib/api/AGENTS.md), and one that can leave totals
          // stale after a buy.
        },
        onError: (error) => {
          if (isSaveUnconfirmedError(error)) return;
          if (notifyIfRateLimited(error)) return;
          if (isDemoReadOnlyError(error)) {
            toast.error(t("demo-read-only-title"), {
              description: t("demo-read-only-description"),
              duration: 9000,
            });
            return;
          }

          // Only a ticker it does not know yet makes the API look one up.
          if (getApiErrorCode(error) === API_ERROR_CODE.FEATURE_DISABLED) {
            setError("assetSymbol", {
              message: t("ticker-unknown-without-market-data"),
            });
            return;
          }
          toast.error(
            getApiErrorMessage(error) ?? t("toast-add-transaction-error"),
            {
              duration: 9000,
            },
          );
        },
      });
    } catch {
      // Error toast is handled by the mutation callback above.
    }
  };

  return (
    <DrawerDialog
      mobileForm="multiple-actions"
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          cleanupModalState();
        } else {
          reset(getDefaultValues());
        }
        setOpen(open);
      }}
      trigger={
        trigger !== undefined ? (
          (trigger ?? undefined)
        ) : (
          <Button>
            <Plus className="size-4" />
            {t("add-transaction")}
          </Button>
        )
      }
      title={t("add-transaction")}
      footer={
        <>
          {canImport && importHref ? (
            <Button asChild variant="ghost">
              <a href={importHref}>
                <Download className="size-4" />
                {t("import-transactions")}
              </a>
            </Button>
          ) : canImport && onImportTransactions ? (
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting}
              onClick={onImportTransactions}
            >
              <Download className="size-4" />
              {t("import-transactions")}
            </Button>
          ) : null}
          <Button
            type="submit"
            loading={isSubmitting}
            disabled={isSubmitting || redemption.isFilling}
            form="add-portfolio-transaction-form"
          >
            {t("add-transaction")}
          </Button>
        </>
      }
    >
      <Form {...methods}>
        <form
          className="w-full space-y-4"
          onSubmit={handleSubmit(onSubmit)}
          id="add-portfolio-transaction-form"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormField
              control={control}
              name="portfolioId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("portfolio")}</FormLabel>
                  <FormControl>
                    {isLoadingPortfoliosData ? (
                      <Spinner />
                    ) : portfoliosData ? (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={field.disabled}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue
                            placeholder={t("portfolio-placeholder")}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {portfoliosData.portfolios.map((portfolio) => (
                              <SelectItem
                                key={portfolio.portfolioKey}
                                value={portfolio.portfolioKey.toString()}
                              >
                                {portfolio.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : null}
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={control}
              name="transactionDate"
              render={({ field: { onChange, value } }) => (
                <FormItem>
                  <FormLabel required>
                    {assetKind === "certificado-aforro" && !isRedemption
                      ? t("portfolio-ca-subscription-date-label")
                      : t("date")}
                  </FormLabel>
                  <FormControl>
                    <DatePicker
                      onSelect={onChange}
                      value={value}
                      disabled={{ after: new Date() }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={control}
              name="financialTransactionTypeId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("transaction-type")}</FormLabel>
                  <FormControl>
                    {isLoadingConfigs ? (
                      <Spinner />
                    ) : configsData ? (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={field.disabled}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue
                            placeholder={t("transaction-type-placeholder")}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {selectableTransactionTypes?.map(
                              (transactionType) => (
                                <SelectItem
                                  key={
                                    transactionType.financialTransactionTypeKey
                                  }
                                  value={transactionType.financialTransactionTypeKey.toString()}
                                >
                                  {t(
                                    `financial-transaction-type-${transactionType.name}` as any,
                                  )}
                                </SelectItem>
                              ),
                            )}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : null}
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField
            control={control}
            name="assetKind"
            render={({ field: { onChange, value } }) => (
              <FormItem>
                <FormLabel>{t("portfolio-ca-asset-kind-label")}</FormLabel>
                <FormControl>
                  <Tabs value={value} onValueChange={onChange}>
                    <TabsList>
                      <TabsTrigger value="ticker">
                        {t("portfolio-ca-asset-kind-ticker")}
                      </TabsTrigger>
                      <TabsTrigger value="certificado-aforro">
                        {t("portfolio-ca-asset-kind-certificado-aforro")}
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormField
              control={control}
              name="brokerId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("broker")}</FormLabel>
                  <FormControl>
                    {isLoadingConfigs ? (
                      <Spinner />
                    ) : configsData ? (
                      <Select
                        value={field.value ?? ""}
                        onValueChange={field.onChange}
                        disabled={field.disabled}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={t("broker-placeholder")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {configsData.brokers.map((broker) => (
                              <SelectItem
                                key={broker.financialBrokerKey}
                                value={broker.financialBrokerKey.toString()}
                              >
                                <div className="flex items-center gap-2">
                                  <Image
                                    src={`/logos/brokers/${broker.name}.svg`}
                                    alt={broker.displayName}
                                    width={16}
                                    height={16}
                                    className="size-4"
                                  />
                                  {broker.displayName}
                                </div>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : null}
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {assetKind === "certificado-aforro" ? (
              <CertificadoAforroSeriesPicker
                control={control}
                isRedemption={isRedemption}
              />
            ) : (
              <FormField
                control={control}
                name="assetSymbol"
                render={({ field: { onChange, value } }) => (
                  <FormItem>
                    <FormLabel required>{t("ticker")}</FormLabel>
                    <FormControl>
                      <TickerAutoComplete
                        acceptsTypedTicker
                        selectedTicker={value}
                        onTickerSelected={(symbol, listing) => {
                          setPickedListing(listing);
                          onChange(symbol);
                        }}
                        variant="compact"
                      />
                    </FormControl>
                    {value && pickedListing?.symbol === value ? (
                      <FormDescription>
                        {describeListing(pickedListing)}
                      </FormDescription>
                    ) : null}
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormField
              control={control}
              name="quantity"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>
                    {isRedemption
                      ? t("portfolio-ca-principal-redeemed-label")
                      : assetKind === "certificado-aforro"
                        ? t("portfolio-ca-principal-label")
                        : t("quantity")}
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="tel"
                      step="any"
                      placeholder="100"
                      {...field}
                      value={formatLocaleNumberInput(field.value, locale)}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {isRedemption ? <RedemptionAmountField {...redemption} /> : null}
            {assetKind === "certificado-aforro" ? null : (
              <FormField
                control={control}
                name="unitPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>
                      {t(
                        isDividend
                          ? "portfolio-dividend-per-share"
                          : "unit-price",
                      )}
                    </FormLabel>
                    <FormControl>
                      <MoneyInput
                        type="tel"
                        step="any"
                        min="0"
                        {...field}
                        value={formatLocaleNumberInput(field.value, locale)}
                        currencyPicker={{
                          value: settlementCurrencyId ?? "",
                          onChange: (value) =>
                            methods.setValue("settlementCurrencyId", value),
                          label: t("currency"),
                          options:
                            buildCurrencyOptions(configsData?.currencies) ?? [],
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
          </div>
          <FormField
            control={control}
            name="hasFees"
            render={({ field }) => (
              <FormItem className="flex-row items-center gap-2">
                <FormLabel className="m-0">{t("add-fees")}</FormLabel>
                <FormControl>
                  <Switch
                    checked={!!field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          {enableFees && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <FormField
                control={control}
                name="feeAmount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>{t("fee-amount")}</FormLabel>
                    <FormControl>
                      <MoneyInput
                        type="tel"
                        step="any"
                        min="0"
                        {...field}
                        value={formatLocaleNumberInput(field.value, locale)}
                        currencyPicker={{
                          value: feeCurrencyId ?? "",
                          onChange: (value) =>
                            methods.setValue("feeCurrencyId", value),
                          label: t("currency"),
                          options:
                            buildCurrencyOptions(configsData?.currencies) ?? [],
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          )}
          <FormField
            control={control}
            name="addOriginalCurrency"
            render={({ field }) => (
              <FormItem className="flex-row items-center gap-2">
                <FormLabel className="m-0">
                  {t("add-original-currency-and-amount")}
                </FormLabel>
                <FormControl>
                  <Switch
                    checked={!!field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          {enableOriginalCurrency && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <FormField
                control={control}
                name="originalUnitPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>{t("original-price")}</FormLabel>
                    <FormControl>
                      <MoneyInput
                        type="tel"
                        step="0.01"
                        min="0"
                        {...field}
                        value={formatLocaleNumberInput(field.value, locale)}
                        currencyPicker={{
                          value: originalCurrencyId ?? "",
                          onChange: (value) =>
                            methods.setValue("originalCurrencyId", value),
                          label: t("currency"),
                          options:
                            buildCurrencyOptions(configsData?.currencies) ?? [],
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          )}
          <FormField
            control={control}
            name="notes"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("notes")}</FormLabel>
                <FormControl>
                  <Textarea
                    placeholder={t("portfolio-transaction-notes-placeholder")}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </form>
      </Form>
    </DrawerDialog>
  );
};

export default PortfolioTransactionAddModal;
