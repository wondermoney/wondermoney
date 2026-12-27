"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import type { Transaction } from "@/lib/api/account/useTransactions";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { formatLocaleNumberInput, zLocaleNumber } from "@/lib/utils/number";

import { Button } from "../ui/button";
import { MoneyInput } from "../ui/MoneyInput";

/** The API's own limit. */
const MAX_OPENING_BALANCE = 999_999_999_999;

/**
 * What the inspector says about an account's opening balance: where the figure comes from and, on
 * a manual account the person can change, the field to correct it. `onSave` rejects when the
 * change was refused, after saying why; what was typed then stays. With amounts hidden the field
 * waits for "Edit", since it holds the figure.
 */
export function OpeningBalanceDetails({
  transaction,
  canEdit,
  onSave,
}: {
  transaction: Transaction;
  canEdit: boolean;
  onSave: (openingBalance: number) => Promise<void>;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const currency = transaction.accountKey.currencyKey.code;
  const schema = useMemo(() => {
    const invalid = t("invalid-initial-balance");
    return z.object({
      openingBalance: zLocaleNumber(locale, invalid, {
        expressions: { currency },
      }).pipe(
        z
          .number()
          .min(-MAX_OPENING_BALANCE, invalid)
          .max(MAX_OPENING_BALANCE, invalid),
      ),
    });
  }, [currency, locale, t]);
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      openingBalance: formatLocaleNumberInput(transaction.balance, locale) as
        | string
        | number,
    },
  });
  const { isDirty, isSubmitting } = form.formState;
  const { hidden: amountsHidden } = usePrivacyMode();
  const [editing, setEditing] = useState(false);

  return (
    <div className="space-y-6">
      <p className="text-muted-foreground text-sm">
        {t(
          transaction.bankSynced === true
            ? "openingBalance.bank-hint"
            : "openingBalance.manual-hint",
        )}
      </p>
      {canEdit && amountsHidden && !editing ? (
        <Button variant="outline" onClick={() => setEditing(true)}>
          {t("edit")}
        </Button>
      ) : null}
      {canEdit && (!amountsHidden || editing) ? (
        <Form {...form}>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit(({ openingBalance }) =>
              // A refusal was already explained: the form only keeps what was typed.
              onSave(openingBalance).catch(() => undefined),
            )}
          >
            <FormField
              control={form.control}
              name="openingBalance"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("initial-balance")}</FormLabel>
                  <FormControl>
                    <MoneyInput
                      {...field}
                      currency={currency}
                      inputMode="decimal"
                      onEvaluated={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              disabled={!isDirty || isSubmitting}
              loading={isSubmitting}
            >
              {t("save")}
            </Button>
          </form>
        </Form>
      ) : null}
    </div>
  );
}
