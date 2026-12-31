import { endOfDay, startOfDay, subDays } from "date-fns";
import { getTranslations } from "next-intl/server";

import { parseTransactionReportScope } from "@/lib/account/transaction-report-scope";
import { getAccounts } from "@/lib/api/account/useAccounts";
import {
  ANY_TRANSACTION_REQUEST,
  getTransactions,
} from "@/lib/api/account/useTransactions";
import { getServerApi } from "@/lib/api/api-server";
import { getConfigs } from "@/lib/api/configs/useConfigs";
import { serverDataTimestamp } from "@/lib/query/server-seed";
import { createMetadata } from "@/lib/utils/metadata";

import AccountsTransactionsClient from "./transactions-client";

export const generateMetadata = async ({
  params,
}: {
  params: Promise<{ locale: string }>;
}) => {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "navigation" });

  return createMetadata({
    title: t("transactions"),
    description: t("transactions"),
  });
};

export default async function AccountsTransactionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  // A report total links here with its scope, so the list holds exactly its rows.
  const reportScope = parseTransactionReportScope(await searchParams);
  const api = await getServerApi(locale);
  const serverRenderedAt = serverDataTimestamp();

  // Server-side parallel data fetching with default date range
  const defaultDateRange = {
    from: startOfDay(subDays(new Date(), 60)),
    to: endOfDay(new Date()),
  };

  const [accountsData, transactionsData, anyTransactionsData, configsData] =
    await Promise.all([
      getAccounts(api),
      getTransactions(
        { fromDate: defaultDateRange.from, toDate: defaultDateRange.to },
        api,
      ),
      // Whether the household has any transaction at all, whatever the date range or filters.
      // Not worth failing the page over: the client asks again, and keeps the ledger meanwhile.
      getTransactions(ANY_TRANSACTION_REQUEST, api).catch(() => undefined),
      getConfigs(api),
    ]);

  return (
    <AccountsTransactionsClient
      // A new scope (or none, from "Show all transactions") starts the page
      // afresh: its date range and table filters belong to the old one.
      key={reportScope ? JSON.stringify(reportScope) : "all"}
      serverRenderedAt={serverRenderedAt}
      initialAccountsData={accountsData}
      initialTransactionsData={transactionsData}
      initialAnyTransactionsData={anyTransactionsData}
      initialConfigsData={configsData}
      defaultDateRange={defaultDateRange}
      reportScope={reportScope}
    />
  );
}
