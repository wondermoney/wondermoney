"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { tradeDateOfDay, tradeDisplayDate } from "@wondermoney/shared/trade-date";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useMemo } from "react";
import { SubmitHandler, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import DatePicker from "@/components/ui/DatePicker";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import useConfigs from "@/lib/api/configs/useConfigs";
import { getApiErrorMessage, isDemoReadOnlyError } from "@/lib/api/errors";
import useUpdatePortfolioTransaction from "@/lib/api/portfolio/useUpdatePortfolioTransaction";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { isSavingsCertificateSymbol } from "@/lib/portfolio/savings-certificate";
import { validateTradeAmounts } from "@/lib/portfolio/transaction-amounts";
import {
  buildCurrencyOptions,
  CURRENCY_TRIGGER_CLASS,
} from "@/lib/utils/currency-field";
import {
  formatWireDecimalInput,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "@/lib/utils/number";
import { useSavedValue } from "@/lib/utils/useSavedValue";

import { Button } from "../ui/button";
import { ComboBoxForm } from "../ui/combobox";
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
import { Textarea } from "../ui/textarea";
import {
  RedemptionAmountField,
  useRedemptionAmount,
} from "./RedemptionAmountField";

interface TransactionData {
  portfolioId: number;
  transactionId: number;
  ticker: string;
  quantity: string;
  unitPrice: string;
  settlementAmount?: string | null;
  transactionDate: string;
  financialTransactionTypeId: number;
  settlementCurrencyId: number;
  brokerId?: number | null;
  feeAmount?: string | null;
  feeCurrencyId?: number | null;
  originalUnitPrice?: string | null;
  originalCurrencyId?: number | null;
  notes?: string | null;
}

interface PortfolioTransactionEditModalProps {
  isOpen: boolean;
  closeModal: () => void;
  data: TransactionData;
}

const createFormSchema = (t: (key: string) => string, locale: string) =>
  z
    .object({
      transactionDate: z.date(),
      financialTransactionTypeId: z.string(),
      quantity: zLocaleNumber(locale, t("invalid-amount")),
      unitPrice: zLocaleNumber(locale, t("invalid-amount")),
      amountReceived: zOptionalLocaleNumber(
        locale,
        t("invalid-amount"),
      ).refine((value) => value === undefined || value > 0, t("invalid-amount")),
      settlementCurrencyId: z.string(),
      brokerId: z.string().optional(),
      feeAmount: zOptionalLocaleNumber(locale, t("invalid-amount")),
      feeCurrencyId: z.string().optional(),
      originalUnitPrice: zOptionalLocaleNumber(locale, t("invalid-amount")),
      originalCurrencyId: z.string().optional(),
      notes: z.string().optional(),
      hasFees: z.boolean().default(false),
      addOriginalCurrency: z.boolean().default(false),
    })
    .superRefine(validateTradeAmounts(t));

type FormProps = z.infer<ReturnType<typeof createFormSchema>>;

/** A trade as it is saved. What is in one group belongs together, and is sent together. */
interface SavedTrade {
  /**
   * What was traded and at what price. The API works the total and the exchange rate out of
   * these, so one sent alone would be combined with what someone else has made of the others.
   */
  amounts: {
    quantity: number;
    unitPrice: number;
    settlementCurrencyId: string;
    originalUnitPrice: number | null;
    originalCurrencyId: string | null;
    /** Only of a savings certificate's redemption; null when it was never given. */
    amountReceived?: number | null;
  };
  broker: { brokerId: number | null };
  date: { transactionDate: string };
  fee: { feeAmount: number | null; feeCurrencyId: string | null };
  notes: { notes: string | null };
  /** Buy or sell. The API signs the quantity by it, whichever quantity it holds. */
  type: { financialTransactionTypeId: string };
}

const isSame = (one: object, other: object) =>
  JSON.stringify(one) === JSON.stringify(other);

const TRADE_TYPE_NAMES = new Set(["BUY", "SELL"]);

/**
 * The types an existing row may be switched to, matching the API's rule: a buy or sell may
 * become the other, any other row (a dividend) keeps its own type. Quantity and unit price
 * mean different things on a trade and a dividend, so switching between them is refused.
 */
function typesEditableFrom<
  T extends { financialTransactionTypeKey: number | string; name: string },
>(types: T[], currentTypeId: number): T[] {
  const isCurrent = (type: T) =>
    Number(type.financialTransactionTypeKey) === Number(currentTypeId);
  const current = types.find(isCurrent);
  if (current && TRADE_TYPE_NAMES.has(current.name)) {
    return types.filter((type) => TRADE_TYPE_NAMES.has(type.name));
  }
  return types.filter(isCurrent);
}

const PortfolioTransactionEditModal = (
  props: PortfolioTransactionEditModalProps,
) => {
  const t = useTranslations();
  const locale = useLocale();
  const formSchema = useMemo(() => createFormSchema(t, locale), [t, locale]);
  const notifyIfRateLimited = useRateLimitToast();
  const { isOpen, closeModal, data } = props;

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs();
  const updateMutation = useUpdatePortfolioTransaction();

  const feeAmount = Number(data.feeAmount);
  const hasFees = Number.isFinite(feeAmount) && feeAmount !== 0;
  const hasOriginalCurrency =
    data.originalUnitPrice != null && Number(data.originalUnitPrice) > 0;
  const selectableTransactionTypes = configsData
    ? typesEditableFrom(
        configsData.financialTransactionTypes,
        data.financialTransactionTypeId,
      )
    : undefined;

  const typeName = (typeId: number | string) =>
    configsData?.financialTransactionTypes.find(
      (type) => Number(type.financialTransactionTypeKey) === Number(typeId),
    )?.name;
  const euroCurrencyId = configsData?.currencies
    .find((currency) => currency.code === "EUR")
    ?.currencyKey.toString();
  // A redemption saved at its principal is one whose amount received was never given.
  const savedPrincipal = Math.abs(Number(data.quantity));
  const savedAmount = Math.abs(Number(data.settlementAmount ?? data.quantity));

  const methods = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: {
      transactionDate: data.transactionDate
        ? tradeDisplayDate(data.transactionDate)
        : undefined,
      financialTransactionTypeId: data.financialTransactionTypeId.toString(),
      // A sale is stored with a negative quantity; the principal redeemed reads as an amount.
      quantity: formatWireDecimalInput(
        isSavingsCertificateSymbol(data.ticker)
          ? String(data.quantity).replace(/^-/, "")
          : data.quantity,
        locale,
      ),
      unitPrice: formatWireDecimalInput(data.unitPrice, locale),
      amountReceived: undefined as string | undefined,
      settlementCurrencyId: data.settlementCurrencyId.toString(),
      brokerId: data.brokerId?.toString(),
      feeAmount:
        data.feeAmount != null
          ? formatWireDecimalInput(data.feeAmount, locale)
          : undefined,
      feeCurrencyId: data.feeCurrencyId?.toString(),
      originalUnitPrice:
        data.originalUnitPrice != null
          ? formatWireDecimalInput(data.originalUnitPrice, locale)
          : undefined,
      originalCurrencyId: data.originalCurrencyId?.toString(),
      notes: data.notes ?? "",
      hasFees,
      addOriginalCurrency: hasOriginalCurrency,
    },
  });

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = methods;
  const [settlementCurrencyId, feeCurrencyId, originalCurrencyId] = useWatch({
    control,
    name: ["settlementCurrencyId", "feeCurrencyId", "originalCurrencyId"],
  });
  const enableFees = useWatch({ control, name: "hasFees" });
  const enableOriginalCurrency = useWatch({ control, name: "addOriginalCurrency" });

  const savedDate = new Date(data.transactionDate);
  const saved = useSavedValue<SavedTrade>({
    amounts: {
      quantity: isSavingsCertificateSymbol(data.ticker)
        ? savedPrincipal
        : Number(data.quantity),
      unitPrice: Number(data.unitPrice),
      settlementCurrencyId: data.settlementCurrencyId.toString(),
      originalUnitPrice: hasOriginalCurrency
        ? Number(data.originalUnitPrice)
        : null,
      originalCurrencyId: hasOriginalCurrency
        ? (data.originalCurrencyId?.toString() ?? null)
        : null,
      // A sale is stored with a negative quantity.
      ...(isSavingsCertificateSymbol(data.ticker) &&
        Number(data.quantity) < 0 && {
          amountReceived: savedAmount === savedPrincipal ? null : savedAmount,
        }),
    },
    broker: { brokerId: data.brokerId ?? null },
    date: { transactionDate: savedDate.toISOString() },
    fee: {
      feeAmount: hasFees ? feeAmount : null,
      feeCurrencyId: hasFees ? (data.feeCurrencyId?.toString() ?? null) : null,
    },
    notes: { notes: data.notes || null },
    type: {
      financialTransactionTypeId: data.financialTransactionTypeId.toString(),
    },
  });
  /** The date saved with the trade while it stays on its day, else the new day's. */
  const savedOrMovedDate = (picked: Date) => {
    const moved = tradeDateOfDay(picked);
    const openedOn = tradeDateOfDay(tradeDisplayDate(data.transactionDate));
    return moved.getTime() === openedOn.getTime() ? savedDate : moved;
  };
  const [typeId, day, principal] = useWatch({
    control,
    name: ["financialTransactionTypeId", "transactionDate", "quantity"],
  });
  const isRedemption =
    isSavingsCertificateSymbol(data.ticker) && typeName(typeId) === "SELL";
  const redemption = useRedemptionAmount({
    assetSymbol: data.ticker,
    enabled: isRedemption,
    fill: useCallback(
      (value: string) => setValue("amountReceived", value),
      [setValue],
    ),
    portfolioId: data.portfolioId,
    principal,
    recorded:
      typeName(data.financialTransactionTypeId) === "SELL"
        ? {
            amount: savedAmount === savedPrincipal ? undefined : savedAmount,
            principal: savedPrincipal,
          }
        : undefined,
    transactionDate: day ? savedOrMovedDate(day).toISOString() : undefined,
    transactionId: data.transactionId,
  });

  const onSubmit: SubmitHandler<FormProps> = async (formData: any) => {
    const trade: SavedTrade = {
      amounts: {
        quantity: formData.quantity,
        unitPrice: formData.unitPrice,
        // The amount received is in euros. With none given, an old redemption keeps its currency.
        settlementCurrencyId:
          (isRedemption && formData.amountReceived != null
            ? euroCurrencyId
            : undefined) ?? formData.settlementCurrencyId,
        originalUnitPrice: formData.addOriginalCurrency
          ? formData.originalUnitPrice
          : null,
        originalCurrencyId: formData.addOriginalCurrency
          ? formData.originalCurrencyId
          : null,
        ...(isRedemption && {
          amountReceived: formData.amountReceived ?? null,
        }),
      },
      broker: {
        brokerId: formData.brokerId
          ? Number.parseInt(formData.brokerId, 10)
          : null,
      },
      // The date saved with the trade, unless it was moved to another day.
      date: {
        transactionDate: savedOrMovedDate(formData.transactionDate).toISOString(),
      },
      fee: {
        feeAmount: formData.hasFees ? formData.feeAmount : null,
        feeCurrencyId: formData.hasFees ? (formData.feeCurrencyId ?? null) : null,
      },
      notes: { notes: formData.notes || null },
      type: { financialTransactionTypeId: formData.financialTransactionTypeId },
    };
    // Only what the person changed is sent (`useSavedValue`): a save puts back nothing that
    // someone else changed since the form was opened.
    const groups = Object.keys(trade) as (keyof SavedTrade)[];
    const body = Object.assign(
      {},
      ...groups
        .filter((group) =>
          saved.known.some((known) => !isSame(known[group], trade[group])),
        )
        .map((group) => trade[group]),
    );
    if (Object.keys(body).length === 0) {
      closeModal();
      return;
    }

    try {
      await saved.save(trade, () => updateMutation.mutateAsync(
        {
          portfolioId: data.portfolioId,
          transactionId: data.transactionId,
          body,
        },
        {
          onSuccess: () => {
            toast.success(t("toast-portfolio-edit-transaction-success"), {
              duration: 9000,
            });
            closeModal();
          },
          onError: (error) => {
            if (notifyIfRateLimited(error)) return;
            if (isDemoReadOnlyError(error)) {
              toast.error(t("demo-read-only-title"), {
                description: t("demo-read-only-description"),
                duration: 9000,
              });
              return;
            }

            toast.error(
              getApiErrorMessage(error) ??
                t("toast-portfolio-edit-transaction-error"),
              {
                duration: 9000,
              },
            );
          },
        },
      ));
    } catch {
      // Error toast is handled by the mutation callback above.
    }
  };

  return (
    <DrawerDialog
      mobileForm="single-action"
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) closeModal();
      }}
      title={`${t("edit-transaction")} — ${data.ticker}`}
      footer={
        <Button
          size="lg"
          type="submit"
          loading={isSubmitting}
          disabled={isSubmitting || redemption.isFilling}
          form="edit-portfolio-transaction-form"
        >
          {t("save")}
        </Button>
      }
    >
      <Form {...methods}>
        <form
          className="w-full space-y-4"
          onSubmit={handleSubmit(onSubmit)}
          id="edit-portfolio-transaction-form"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormField
              control={control}
              name="transactionDate"
              render={({ field: { onChange, value } }) => (
                <FormItem>
                  <FormLabel className="font-semibold" required>
                    {t("date")}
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
                  <FormLabel className="font-semibold" required>
                    {t("transaction-type")}
                  </FormLabel>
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
                          <SelectValue placeholder={t("transaction-type")} />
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

            <FormField
              control={control}
              name="brokerId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-semibold">{t("broker")}</FormLabel>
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
                          <SelectValue placeholder={t("broker")} />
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
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormField
              control={control}
              name="quantity"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-semibold" required>
                    {t(
                      isRedemption
                        ? "portfolio-ca-principal-redeemed-label"
                        : "quantity",
                    )}
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="tel"
                      step="any"
                      placeholder="100"
                      {...field}
                      value={(field.value as string) ?? ""}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {isRedemption ? (
              <RedemptionAmountField
                {...redemption}
                labelClassName="font-semibold"
              />
            ) : (
              <FormField
                control={control}
                name="unitPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required className="font-semibold">
                      {t("unit-price")}
                    </FormLabel>
                    <FormControl>
                      <MoneyInput
                        type="tel"
                        step="any"
                        min="0"
                        {...field}
                        value={(field.value as string) ?? ""}
                        currencySlot={
                          <ComboBoxForm
                            triggerClassName={CURRENCY_TRIGGER_CLASS}
                            field={{
                              value: settlementCurrencyId,
                            }}
                            onSelect={(opt) => {
                              methods.setValue(
                                "settlementCurrencyId",
                                opt?.value || "",
                              );
                            }}
                            placeholder={t("currency")}
                            options={buildCurrencyOptions(configsData?.currencies)}
                          />
                        }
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
                <FormLabel className="m-0 font-semibold">
                  {t("add-fees")}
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

          {enableFees && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <FormField
                control={control}
                name="feeAmount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required className="font-semibold">
                      {t("fee-amount")}
                    </FormLabel>
                    <FormControl>
                      <MoneyInput
                        type="tel"
                        step="any"
                        min="0"
                        {...field}
                        value={(field.value as string) ?? ""}
                        currencySlot={
                          <ComboBoxForm
                            triggerClassName={CURRENCY_TRIGGER_CLASS}
                            field={{
                              value: feeCurrencyId,
                            }}
                            onSelect={(opt) => {
                              methods.setValue(
                                "feeCurrencyId",
                                opt?.value || "",
                              );
                            }}
                            placeholder={t("currency")}
                            options={buildCurrencyOptions(configsData?.currencies)}
                          />
                        }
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
                <FormLabel className="m-0 font-semibold">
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
                    <FormLabel required className="font-semibold">
                      {t("original-price")}
                    </FormLabel>
                    <FormControl>
                      <MoneyInput
                        type="tel"
                        step="any"
                        min="0"
                        {...field}
                        value={(field.value as string) ?? ""}
                        currencySlot={
                          <ComboBoxForm
                            triggerClassName={CURRENCY_TRIGGER_CLASS}
                            field={{
                              value: originalCurrencyId,
                            }}
                            onSelect={(opt) => {
                              methods.setValue(
                                "originalCurrencyId",
                                opt?.value || "",
                              );
                            }}
                            placeholder={t("currency")}
                            options={buildCurrencyOptions(configsData?.currencies)}
                          />
                        }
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
                <FormLabel className="font-semibold">{t("notes")}</FormLabel>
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

export default PortfolioTransactionEditModal;
