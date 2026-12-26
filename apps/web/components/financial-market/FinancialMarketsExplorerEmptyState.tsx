"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { ExplorerCompanyCards } from "./ExplorerCompanyCards";

interface FinancialMarketsExplorerEmptyStateProps {
  children?: ReactNode;
}

export default function FinancialMarketsExplorerEmptyState({
  children,
}: FinancialMarketsExplorerEmptyStateProps) {
  const t = useTranslations();

  return (
    <div className="flex flex-col gap-10 lg:gap-12">
      <div className="flex flex-col gap-2">
        {children}
        <p className="text-muted-foreground max-w-2xl text-sm">
          {t("financial-markets-explorer-empty-description")}
        </p>
      </div>
      <ExplorerCompanyCards />
    </div>
  );
}
