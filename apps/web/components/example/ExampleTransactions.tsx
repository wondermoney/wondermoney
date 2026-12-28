"use client";

import { useTranslations } from "next-intl";

import TransactionsList from "@/components/account/TransactionsList";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { LeadStat } from "@/components/ui/PageLead";
import { RowsSkeleton } from "@/components/ui/RuledSection";
import {
  EXAMPLE_TRANSACTION_DAYS,
  useExampleTransactions,
} from "@/lib/example/useExample";

import { ExampleHeading } from "./ExampleHeading";
import { readOnlyRows } from "./ExampleHome";

/** The example household's last month of transactions: what came in, what went out, and each row. */
export function ExampleTransactions() {
  const t = useTranslations();
  const { data, error, isPending, refetch } = useExampleTransactions();
  const currency =
    data?.completeness?.currencyCode ??
    data?.transactions[0]?.appuserCurrencyKey.code ??
    "EUR";

  return (
    <div className="flex max-w-3xl flex-col gap-8" aria-busy={isPending}>
      <ExampleHeading
        note={t("exampleData.last-days", { days: EXAMPLE_TRANSACTION_DAYS })}
      >
        {t("navigation.transactions")}
      </ExampleHeading>
      {isPending ? (
        <RowsSkeleton rows={8} />
      ) : error ? (
        <DataLoadError error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <dl className="flex flex-wrap gap-x-8 gap-y-4">
            <LeadStat label={t("homeOverview.timeline.in")}>
              <Amount value={data.moneyIn} currency={currency} />
            </LeadStat>
            <LeadStat label={t("homeOverview.timeline.out")}>
              <Amount value={data.moneyOut} currency={currency} />
            </LeadStat>
          </dl>
          <TransactionsList
            transactions={readOnlyRows(data.transactions)}
            limit={data.transactions.length}
          />
        </>
      )}
    </div>
  );
}
