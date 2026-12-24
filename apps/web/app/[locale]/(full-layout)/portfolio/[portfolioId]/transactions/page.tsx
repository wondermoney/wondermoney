import { endOfDay, startOfDay, subDays } from "date-fns";
import { notFound } from "next/navigation";

import { getServerApi } from "@/lib/api/api-server";
import { serverRenderedTradesEnd } from "@/lib/api/portfolio/portfolioTransactionPages";
import { getPortfolioTransactions } from "@/lib/api/portfolio/usePortfolioTransactions";
import { serverDataTimestamp } from "@/lib/query/server-seed";

import PortfolioTransactionsClient from "./portfolio-transactions-client";

interface PortfolioTransactionsPageProps {
  params: Promise<{ locale: string; portfolioId: string }>;
  searchParams: Promise<{ import?: string }>;
}

export default async function PortfolioTransactionsPage({
  params,
  searchParams,
}: PortfolioTransactionsPageProps) {
  const [{ locale, portfolioId }, { import: importMode }] = await Promise.all([
    params,
    searchParams,
  ]);

  if (!portfolioId) {
    notFound();
  }

  const api = await getServerApi(locale);
  const serverRenderedAt = serverDataTimestamp();

  const defaultDateRange = {
    from: startOfDay(subDays(new Date(), 60)),
    to: endOfDay(new Date()),
  };

  const [portfolioTransactionsData, anyPortfolioTransactionsData] =
    await Promise.all([
      getPortfolioTransactions(
        {
          portfolioId,
          fromDate: defaultDateRange.from,
          toDate: serverRenderedTradesEnd(),
        },
        api,
      ),
      getPortfolioTransactions({ portfolioId, limit: 1 }, api),
    ]);

  return (
    <PortfolioTransactionsClient
      portfolioId={portfolioId}
      serverRenderedAt={serverRenderedAt}
      initialPortfolioTransactionsData={portfolioTransactionsData}
      hasAnyTransactions={
        (anyPortfolioTransactionsData.transactions?.length ?? 0) > 0
      }
      defaultDateRange={defaultDateRange}
      initialImportOpen={importMode === "1"}
    />
  );
}
