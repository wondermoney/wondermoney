import { notFound } from "next/navigation";

import { getServerApi } from "@/lib/api/api-server";
import { getPortfolioHoldings } from "@/lib/api/portfolio/usePortfolioHoldings";
import { serverDataTimestamp } from "@/lib/query/server-seed";

import PortfolioHoldingsClient from "./portfolio-holdings-client";

export default async function PortfolioHoldingsPage({
  params,
}: { params: Promise<{ locale: string; portfolioId: string }> }) {
  const { locale, portfolioId } = await params;

  if (!portfolioId) {
    notFound();
  }

  const api = await getServerApi(locale);
  const serverRenderedAt = serverDataTimestamp();

  const portfolioHoldingsData = await getPortfolioHoldings(portfolioId, api);

  return (
    <PortfolioHoldingsClient
      portfolioId={portfolioId}
      serverRenderedAt={serverRenderedAt}
      initialPortfolioHoldingsData={portfolioHoldingsData}
    />
  );
}
