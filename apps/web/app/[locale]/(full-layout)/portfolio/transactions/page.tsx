import { endOfDay, startOfDay, subDays } from "date-fns";
import { getTranslations } from "next-intl/server";

import { getServerApi } from "@/lib/api/api-server";
import { serverRenderedTradesEnd } from "@/lib/api/portfolio/portfolioTransactionPages";
import { getPortfolios } from "@/lib/api/portfolio/usePortfolios";
import { getPortfoliosTransactions } from "@/lib/api/portfolio/usePortfoliosTransactions";
import { serverDataTimestamp } from "@/lib/query/server-seed";
import { createMetadata } from "@/lib/utils/metadata";

import PortfolioTransactionsClient from "./portfolio-transactions-client";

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

export default async function PortfolioTransactionsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const api = await getServerApi(locale);
  const serverRenderedAt = serverDataTimestamp();

  const defaultDateRange = {
    from: startOfDay(subDays(new Date(), 60)),
    to: endOfDay(new Date()),
  };

  const [
    portfoliosData,
    portfoliosTransactionsData,
    anyPortfoliosTransactionsData,
  ] = await Promise.all([
    getPortfolios(api),
    getPortfoliosTransactions(
      {
        fromDate: defaultDateRange.from,
        toDate: serverRenderedTradesEnd(),
      },
      api,
    ),
    getPortfoliosTransactions({ limit: 1 }, api),
  ]);

  return (
    <PortfolioTransactionsClient
      serverRenderedAt={serverRenderedAt}
      initialPortfoliosData={portfoliosData}
      initialPortfoliosTransactionsData={portfoliosTransactionsData}
      hasAnyTransactions={
        (anyPortfoliosTransactionsData.transactions?.length ?? 0) > 0
      }
      defaultDateRange={defaultDateRange}
    />
  );
}
