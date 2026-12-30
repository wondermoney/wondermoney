"use client";

import { Download, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { PageTour } from "./PageTour";
import { TourPanel, TourTransactions } from "./tour-parts";

function TransactionListPreview() {
  return (
    <TourPanel>
      <TourTransactions />
    </TourPanel>
  );
}

function FilteredTransactionsPreview() {
  const t = useTranslations();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["date", "account", "category"] as const).map((filter) => (
          <span
            key={filter}
            className="border-border text-muted-foreground rounded-full border px-3 py-1 text-xs"
          >
            {t(filter)}
          </span>
        ))}
      </div>
      <TourPanel>
        <TourTransactions limit={3} />
      </TourPanel>
    </div>
  );
}

function ImportActionsPreview() {
  const t = useTranslations();

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {[
          { icon: Plus, label: t("add-transaction") },
          { icon: Download, label: t("import-transactions") },
        ].map(({ icon: Icon, label }) => (
          <TourPanel key={label} className="flex flex-col items-center gap-2">
            <div className="bg-primary/10 flex h-8 w-8 items-center justify-center rounded-full">
              <Icon className="text-primary h-4 w-4" />
            </div>
            <span className="text-center text-xs font-medium">{label}</span>
          </TourPanel>
        ))}
      </div>
      <TourPanel>
        <TourTransactions limit={2} />
      </TourPanel>
    </div>
  );
}

export function AccountsTransactionsOnboarding() {
  const t = useTranslations();
  const onboardingSlides = [
    {
      preview: <TransactionListPreview />,
      content: t("onboarding.transactions.content1"),
    },
    {
      preview: <FilteredTransactionsPreview />,
      content: t("onboarding.transactions.content2"),
    },
    {
      preview: <ImportActionsPreview />,
      content: t("onboarding.transactions.content3"),
    },
  ];

  return <PageTour feature="transactions" slides={onboardingSlides} />;
}
