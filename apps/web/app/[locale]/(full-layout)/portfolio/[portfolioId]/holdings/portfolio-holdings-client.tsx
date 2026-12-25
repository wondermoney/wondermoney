"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import PortfolioHoldingsEmptyState from "@/components/portfolio/PortfolioHoldingsEmptyState";
import PortfolioHoldingsTable from "@/components/portfolio/PortfolioHoldingsTable";
import PortfolioTransactionAddModal from "@/components/portfolio/PortfolioTransactionAddModal";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { Spinner } from "@/components/ui/Spinner";
import usePortfolio from "@/lib/api/portfolio/usePortfolio";
import type { GetPortfolioHoldingsResponse } from "@/lib/api/portfolio/usePortfolioHoldings";
import usePortfolioHoldings from "@/lib/api/portfolio/usePortfolioHoldings";
import { serverSeed } from "@/lib/query/server-seed";

interface PortfolioHoldingsClientProps {
  portfolioId: string;
  serverRenderedAt: number;
  initialPortfolioHoldingsData: GetPortfolioHoldingsResponse;
}

export default function PortfolioHoldingsClient({
  portfolioId,
  serverRenderedAt,
  initialPortfolioHoldingsData,
}: PortfolioHoldingsClientProps) {
  const t = useTranslations();
  const [isAddTransactionOpen, setIsAddTransactionOpen] = useState(false);

  // Only names the way back; the page does not wait for it.
  const { data: portfolioData } = usePortfolio(Number(portfolioId));

  const {
    data: portfoliosHoldingsData,
    isLoading: isLoadingPortfoliosHoldings,
  } = usePortfolioHoldings(portfolioId, {
    ...serverSeed(initialPortfolioHoldingsData, serverRenderedAt),
  });

  if (isLoadingPortfoliosHoldings) {
    return (
      <div className="flex h-[100px] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const noHoldings =
    !portfoliosHoldingsData?.holdings ||
    portfoliosHoldingsData.holdings.length === 0;

  if (noHoldings) {
    return (
      <>
        <PortfolioHoldingsEmptyState
          onCreatePortfolio={() => setIsAddTransactionOpen(true)}
        />
        <PortfolioTransactionAddModal
          isOpen={isAddTransactionOpen}
          setOpen={setIsAddTransactionOpen}
          defaultPortfolioId={portfolioId}
          trigger={<span />}
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <ObjectHeader
        backHref={`/portfolio/${portfolioId}`}
        backLabel={portfolioData?.portfolio.name ?? t("portfolio")}
        title={t("holdings")}
      />
      <section className="border-border bg-card rounded-lg border">
        <PortfolioHoldingsTable
          transactions={portfoliosHoldingsData?.holdings ?? []}
          portfolioId={portfolioId}
        />
      </section>
    </div>
  );
}
