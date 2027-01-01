"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/Typography";

/** In place of an empty list when the portfolio has transactions, only none in the dates on screen. */
export default function PortfolioTransactionsOtherDates({
  onShowAll,
}: {
  onShowAll: () => void;
}) {
  const t = useTranslations();
  return (
    <div className="bg-muted flex min-h-36 w-full flex-col items-center justify-center gap-4 p-4 text-center">
      <Text variant="mutedText">{t("portfolio-transactions-other-dates")}</Text>
      <Button variant="outline" className="max-sm:min-h-11" onClick={onShowAll}>
        {t("portfolio-transactions-show-all")}
      </Button>
    </div>
  );
}
