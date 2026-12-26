"use client";

import { subDays } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useSampleMoney } from "@/lib/preview/useSampleMoney";
import { cn } from "@/lib/utils";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import { formatShortDateForLocale } from "@/lib/utils/formatDate";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

/** The pictures of the introduction tours: made-up rows, in the reader's language and currency. */

/** A round example amount, with no decimals to read past. */
export function useRoundSampleMoney() {
  const formatSample = useSampleMoney();
  return (amount: number, options?: Intl.NumberFormatOptions) =>
    formatSample(amount, { maximumFractionDigits: 0, ...options });
}

export function TourPanel({
  title,
  className,
  children,
}: {
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("border-border bg-card rounded-lg border p-4", className)}
    >
      {title ? (
        <p className="text-muted-foreground mb-2 text-xs font-medium">
          {title}
        </p>
      ) : null}
      {children}
    </div>
  );
}

/** Figures under their labels. They wrap, so an amount of many digits is never cut. */
export function TourStats({
  stats,
}: {
  stats: { label: string; value: string; className?: string }[];
}) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-3">
      {stats.map((stat) => (
        <div key={stat.label}>
          <dt className="text-muted-foreground text-xs">{stat.label}</dt>
          <dd
            className={cn("mt-1 font-mono text-sm font-medium", stat.className)}
          >
            {stat.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TourBar({ share }: { share: number }) {
  return (
    <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
      <div
        className="bg-primary h-full rounded-full"
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

/** A category's name, by the key the API stores it under. */
export function useCategoryName() {
  const t = useTranslations();
  return (name: string) => t(getCategoryTranslationKey(name));
}

/** What each category took of the month's spending. */
export function TourSpending({
  rows,
}: {
  rows: { category: string; amount: number; share: number }[];
}) {
  const money = useRoundSampleMoney();
  const categoryName = useCategoryName();

  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <div key={row.category} className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs">
            <span>{categoryName(row.category)}</span>
            <span className="font-mono font-medium">{money(row.amount)}</span>
          </div>
          <TourBar share={row.share} />
        </div>
      ))}
    </div>
  );
}

/** A budget's categories: what was spent of what was planned, as a bar and in figures. */
export function TourPlan({
  rows,
}: {
  rows: { category: string; planned: number; spent: number }[];
}) {
  const t = useTranslations();
  const money = useRoundSampleMoney();
  const categoryName = useCategoryName();
  const formatPercentage = useFormatPercentage();
  const total = {
    planned: rows.reduce((sum, row) => sum + row.planned, 0),
    spent: rows.reduce((sum, row) => sum + row.spent, 0),
  };

  return (
    <div className="divide-border divide-y">
      {[
        ...rows.map((row) => ({ ...row, name: categoryName(row.category) })),
        { ...total, name: t("total") },
      ].map((row) => (
        <div key={row.name} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="text-sm font-medium">{row.name}</span>
            <span className="text-muted-foreground text-xs">
              {t.rich("budgetPage.spent-of", {
                spent: () => (
                  <span className="text-foreground font-mono font-medium">
                    {money(row.spent)}
                  </span>
                ),
                planned: () => (
                  <span className="font-mono">{money(row.planned)}</span>
                ),
              })}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <TourBar share={row.spent / row.planned} />
            <span className="text-muted-foreground shrink-0 font-mono text-xs">
              {formatPercentage(row.spent / row.planned, {
                maximumFractionDigits: 0,
              })}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

const SAMPLE_TRANSACTIONS = [
  {
    merchant: "supermarket",
    category: "GROCERIES",
    daysAgo: 1,
    amount: -42.3,
    color: "bg-info text-info-foreground",
  },
  {
    merchant: "music",
    category: "STREAMING_SERVICES",
    daysAgo: 2,
    amount: -9.99,
    color: "bg-primary text-primary-foreground",
  },
  {
    merchant: "employer",
    category: "SALARY",
    daysAgo: 6,
    amount: 3200,
    color: "bg-success text-success-foreground",
  },
  {
    merchant: "shop",
    category: "GENERAL_MERCHANDISE",
    daysAgo: 9,
    amount: -65,
    color: "bg-warning text-warning-foreground",
  },
  {
    merchant: "taxi",
    category: "TRANSPORTATION",
    daysAgo: 11,
    amount: -12.5,
    color: "bg-warning text-warning-foreground",
  },
] as const;

/** The example transactions, newest first, named and dated for the reader. */
export function useSampleTransactions() {
  const t = useTranslations("onboarding.samples.merchants");
  const locale = useLocale();
  const categoryName = useCategoryName();
  const today = new Date();

  return SAMPLE_TRANSACTIONS.map((tx) => ({
    key: tx.merchant,
    merchant: t(tx.merchant),
    category: categoryName(tx.category),
    date: formatShortDateForLocale(subDays(today, tx.daysAgo), locale),
    amount: tx.amount,
    color: tx.color,
  }));
}

/** The first `limit` example transactions, newest first. */
export function TourTransactions({ limit }: { limit?: number }) {
  const formatSample = useSampleMoney();
  const transactions = useSampleTransactions();

  return (
    <div className="divide-border divide-y">
      {transactions.slice(0, limit).map((tx) => (
        <div
          key={tx.key}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              aria-hidden="true"
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full",
                tx.color,
              )}
            >
              <span className="text-xs font-bold">{tx.merchant[0]}</span>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium">{tx.merchant}</p>
              <p className="text-muted-foreground text-xs">
                <span>{tx.date}</span> &middot; <span>{tx.category}</span>
              </p>
            </div>
          </div>
          <span
            className={cn(
              "ml-auto shrink-0 font-mono text-sm font-medium",
              tx.amount > 0 && "text-success-text",
            )}
          >
            {formatSample(tx.amount, { signDisplay: "exceptZero" })}
          </span>
        </div>
      ))}
    </div>
  );
}
