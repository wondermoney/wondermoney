"use client";

import { useTranslations } from "next-intl";
import type { ControllerRenderProps } from "react-hook-form";

import { ownDateRange } from "@/lib/account/own-date";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

import { Button } from "../ui/button";
import {
  FormControl,
  FormDescription,
  FormItem,
  FormLabel,
  FormMessage,
} from "../ui/Form";
import { Input } from "../ui/input";

/**
 * The transaction's date. On one the bank sent (`bankDay` set), a date of the person's own: the
 * bank's shows beside it while the two differ, with the way back to it.
 */
export function TransactionDateField({
  bankDay,
  disabled,
  field,
  onUseBankDay,
}: {
  bankDay: string | undefined;
  disabled: boolean;
  field: Omit<ControllerRenderProps, "value"> & { value?: string };
  onUseBankDay: () => void;
}) {
  const t = useTranslations();
  const formatShortDate = useFormatShortDate();
  const differs = bankDay !== undefined && field.value !== bankDay;

  return (
    <FormItem>
      <FormLabel>{t("date")}</FormLabel>
      <FormControl>
        <Input
          {...field}
          {...(bankDay === undefined ? {} : ownDateRange(bankDay))}
          type="date"
          value={field.value ?? ""}
        />
      </FormControl>
      {differs ? (
        <div className="flex flex-wrap items-center gap-x-3">
          <FormDescription>
            {t("ownDate.bank-date", {
              date: formatShortDate(transactionDisplayDate(bankDay), {
                alwaysShowYear: true,
              }),
            })}
          </FormDescription>
          <Button
            type="button"
            variant="link"
            className="min-h-11 px-0 md:h-auto md:min-h-0"
            disabled={disabled}
            onClick={onUseBankDay}
          >
            {t("ownDate.use-bank-date")}
          </Button>
        </div>
      ) : null}
      <FormMessage />
    </FormItem>
  );
}
