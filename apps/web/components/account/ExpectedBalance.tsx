"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type {
  Account,
  ExpectedBalanceEntry,
} from "@/lib/api/account/useAccounts";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

/**
 * "Expected balance", a line under the account's balance: the bank's figure plus the entries people typed
 * that the bank has not sent. It opens to those entries. Renders nothing while it is no different.
 */
export function ExpectedBalance({
  account,
  inOwnerCurrency,
  canOpenEntry,
  onOpenEntry,
}: {
  account: Pick<Account, "balance" | "currencyKey" | "accountOwnerAppuserKey" | "expectedBalance">;
  /** The balance above is in the owner's currency, with the account's own beside it. */
  inOwnerCurrency: boolean;
  /** Whether the page can show this transaction's details. */
  canOpenEntry: (transactionKey: number) => boolean;
  onOpenEntry: (transactionKey: number) => void;
}) {
  const t = useTranslations("bankWait");
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openingEntry = useRef(false);
  const expected = account.expectedBalance;
  if (!expected) return null;

  const currency = account.currencyKey.code;
  const converted = inOwnerCurrency ? expected.appuserCurrencyBalance : null;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        openingEntry.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
        className="group focus-visible:ring-ring -mx-1 inline-flex min-h-11 w-fit max-w-full flex-wrap items-center gap-x-2 rounded-sm px-1 text-left focus-visible:ring-2 focus-visible:outline-none sm:min-h-8"
      >
        <span className="text-muted-foreground group-hover:text-foreground text-sm transition-colors">
          {t("expected-balance")}
        </span>{" "}
        <span className="inline-flex items-center gap-x-2">
          <Amount
            value={converted ?? expected.balance}
            currency={
              converted === null
                ? currency
                : account.accountOwnerAppuserKey.currencyKey.code
            }
            className="font-mono text-base"
          />{" "}
          {converted === null ? null : (
            <Amount
              value={expected.balance}
              currency={currency}
              className="text-muted-foreground font-mono text-sm"
            />
          )}
          <ChevronDown
            className="text-muted-foreground size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t("expected-balance")}
        className="flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-3 text-sm"
        onCloseAutoFocus={(event) => {
          // The details that opened have the focus, and give it back to the line when they close.
          if (openingEntry.current) event.preventDefault();
        }}
      >
        <p className="text-muted-foreground">{t("what-it-is")}</p>
        <div className="flex min-h-0 flex-col">
          <Line label={t("bank-balance")}>
            <Amount value={account.balance} currency={currency} />
          </Line>
          {/* The padding leaves room for a focus ring, which the scroll area would cut. */}
          <ul className="divide-border border-border -mx-1 min-h-0 divide-y overflow-y-auto border-y px-1">
            {expected.entries.map((entry) => (
              <li key={entry.transactionKey}>
                {canOpenEntry(entry.transactionKey) ? (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    className="hover:bg-accent focus-visible:ring-ring -mx-1 flex min-h-11 w-[calc(100%+0.5rem)] items-center justify-between gap-3 rounded-sm px-1 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                    onClick={() => {
                      openingEntry.current = true;
                      triggerRef.current?.focus();
                      setOpen(false);
                      onOpenEntry(entry.transactionKey);
                    }}
                  >
                    <Entry entry={entry} currency={currency} />
                  </button>
                ) : (
                  <div className="flex min-h-11 items-center justify-between gap-3 py-2">
                    <Entry entry={entry} currency={currency} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Line label={t("expected-balance")} strong>
            <Amount value={expected.balance} currency={currency} />
          </Line>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Line({
  label,
  strong = false,
  children,
}: {
  label: string;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      className={`flex items-baseline justify-between gap-3 py-2 ${strong ? "pb-0 font-medium" : "pt-0"}`}
    >
      <span>{label}</span>{" "}
      <span className="shrink-0 font-mono">{children}</span>
    </p>
  );
}

function Entry({
  entry,
  currency,
}: {
  entry: ExpectedBalanceEntry;
  currency: string;
}) {
  const formatShortDate = useFormatShortDate();
  const date = transactionDisplayDate(entry.transactionDate);
  return (
    <>
      <span className="min-w-0">
        <span className="block truncate">
          {entry.merchantName?.trim() || entry.description?.trim() || "—"}
        </span>{" "}
        <span className="text-muted-foreground block text-xs">
          {Number.isNaN(date.getTime()) ? "—" : formatShortDate(date)}
        </span>
      </span>{" "}
      <Amount
        value={entry.amount}
        currency={currency}
        signed
        className="shrink-0 font-mono"
      />
    </>
  );
}
