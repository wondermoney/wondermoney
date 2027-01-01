import { z } from "zod";

import { NEW_TRANSACTION_MERCHANT_PREFIX } from "@/lib/account/transaction-merchant";
import {
  amountExpressionResult,
  zLocaleNumber,
  zOptionalLocaleNumber,
} from "@/lib/utils/number";
import { enteredTransactionDate } from "@/lib/utils/transaction-date";

/** Where the form's amounts get their currency codes: it holds only ids. */
export interface TransactionFormCurrencies {
  ofAccount: (accountId: string | undefined) => string | undefined;
  ofCurrency: (currencyId: string | undefined) => string | undefined;
}

/**
 * The add-transaction form, shared by manual entry and OCR confirmation.
 *
 * `hasOriginalAmount` mirrors the "original currency amount" switch. The
 * original-currency inputs are only mounted while it is on, but React Hook
 * Form keeps an unmounted field's last value, so the parsed output drops
 * `originalAmount`, `originalCurrencyId` and `exchangeRate` whenever the
 * switch is off.
 *
 * Amounts are read in the user's `locale` ("1.234,56" in pt and es); an
 * unreadable or blank amount is an `invalid-amount` error, never another number.
 * A sum typed into one ("12.40+3.15") rounds to the decimals of that amount's
 * currency, two when `currencies` does not know it.
 */
export const createTransactionFormSchema = (
  t: (key: string) => string,
  locale: string,
  currencies?: TransactionFormCurrencies,
) => {
  const noOriginalAmount = {
    originalAmount: undefined,
    originalCurrencyId: undefined,
    exchangeRate: undefined,
  };
  // A field nobody touched is undefined, which `min` never sees: the type check has to carry the
  // message as well, or the form shows Zod's own English text.
  const schema = z
    .object({
      transactionDate: z.date(t("invalid-date")).default(new Date()),
      transactionTypeId: z
        .string(t("invalid-transaction-type"))
        .min(1, t("invalid-transaction-type")),
      accountId: z
        .string(t("invalid-account"))
        .min(1, t("invalid-account")),
      notes: z.string().optional(),
      description: z.string(),
      hasOriginalAmount: z.boolean().default(false),
      // The API contract is a positive magnitude plus a separate
      // transactionTypeId for direction, but a YNAB/Monarch-style user
      // naturally types an expense as e.g. "-127.53". Normalize the sign
      // instead of rejecting it — the type field already conveys direction.
      originalAmount: zOptionalLocaleNumber(locale, t("invalid-amount"))
        .optional()
        .transform((val) =>
          val === undefined || val === 0 ? undefined : Math.abs(val),
        ),
      originalCurrencyId: z.string().optional(),
      exchangeRate: zOptionalLocaleNumber(locale, t("invalid-amount"))
        .optional()
        .pipe(z.number().min(0, t("invalid-amount")).optional())
        .transform((val) => (val === 0 ? undefined : val)),
      settlementAmount: zLocaleNumber(locale, t("invalid-amount"))
        .transform((val) => Math.abs(val))
        .pipe(z.number().min(0, t("invalid-value"))),
      settlementCurrencyId: z
        .string(t("invalid-value"))
        .min(1, t("invalid-value")),
      // What the account was charged, asked for when no exchange rate gives it.
      chargedAmount: zOptionalLocaleNumber(locale, t("invalid-amount"))
        .optional()
        .transform((val) => (val ? Math.abs(val) : undefined)),
      transactionMerchantId: z.string(
        t("invalid-transaction-merchant-required"),
      ),
      transactionMerchantName: z.string().trim(),
      categoryId: z.string().optional(),
      tagIds: z.array(z.number().int().positive()).max(50).optional(),
    })
    .refine(
      (data) => {
        if (!data.hasOriginalAmount) {
          return true;
        }
        if (data.originalAmount && !data.originalCurrencyId) {
          return false;
        }
        if (!data.originalAmount && data.originalCurrencyId) {
          return false;
        }
        return true;
      },
      {
        message: t("invalid-original-amount-currency-pair"),
        path: ["originalAmount"],
      },
    )
    .refine(
      (data) => {
        return !!(data.transactionMerchantId || data.transactionMerchantName);
      },
      {
        message: t("invalid-transaction-merchant-required"),
        path: ["transactionMerchantId"],
      },
    )
    .transform(({ hasOriginalAmount, ...data }) =>
      hasOriginalAmount && data.originalAmount !== undefined
        ? data
        : { ...data, ...noOriginalAmount },
    );

  /** A typed sum as its result; anything else is left for the field's own parser. */
  const settled = <T>(amount: T, currency: string | undefined) =>
    typeof amount === "string"
      ? (amountExpressionResult(amount, locale, currency) ?? amount)
      : amount;

  // Sums are worked out here, where each amount's currency is at hand, and unfinished inputs
  // are discarded before their number parsers can reject a hidden field.
  return z.preprocess(
    (input: z.input<typeof schema>) =>
      input && {
        ...input,
        settlementAmount: settled(
          input.settlementAmount,
          currencies?.ofCurrency(input.settlementCurrencyId),
        ),
        chargedAmount: settled(
          input.chargedAmount,
          currencies?.ofAccount(input.accountId),
        ),
        ...(input.hasOriginalAmount
          ? {
              originalAmount: settled(
                input.originalAmount,
                currencies?.ofCurrency(input.originalCurrencyId),
              ),
            }
          : noOriginalAmount),
      },
    schema,
  );
};

export type TransactionFormValues = z.infer<
  ReturnType<typeof createTransactionFormSchema>
>;

/**
 * The entry with what the account was charged as its amount, in the account's
 * currency, and the amount typed beside it as the original one.
 */
export const withChargedAmount = (
  values: TransactionFormValues,
  accountCurrencyId: string,
): TransactionFormValues =>
  values.chargedAmount === undefined
    ? values
    : {
        ...values,
        chargedAmount: undefined,
        exchangeRate: undefined,
        originalAmount: values.settlementAmount,
        originalCurrencyId: values.settlementCurrencyId,
        settlementAmount: values.chargedAmount,
        settlementCurrencyId: accountCurrencyId,
      };

/**
 * The date is sent so it counts on the chosen day (`enteredTransactionDate`).
 *
 * The merchant picker stores either an existing merchant's key or a
 * `[NewMerchant]-<name>` placeholder; the API takes the key as a number and
 * creates a new merchant from `transactionMerchantName` when it is absent.
 */
export const toTransactionRequest = ({
  chargedAmount: _chargedAmount,
  transactionDate,
  transactionMerchantId,
  ...values
}: TransactionFormValues) => ({
  ...values,
  transactionDate: enteredTransactionDate(transactionDate),
  transactionMerchantId:
    transactionMerchantId &&
    !transactionMerchantId.startsWith(NEW_TRANSACTION_MERCHANT_PREFIX)
      ? Number(transactionMerchantId)
      : undefined,
});
