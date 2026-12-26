"use client";

import { Download, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import useOnboarding from "@/lib/api/user/useOnboarding";
import useUpdateOnboarding from "@/lib/api/user/useUpdateOnboarding";
import { useUser } from "@/lib/auth/user-context";

import { DrawerDialog } from "../ui/dialog-responsive";
import { LearningTip } from "../ui/learning-tip";
import { OnboardingCarousel } from "./OnboardingCarousel";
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
  const user = useUser();
  const { data: onboardingData } = useOnboarding(user?.id);
  const [isTransactionsOnboardingOpen, setIsTransactionsOnboardingOpen] =
    useState(false);

  const shouldShowTransactionsOnboarding = onboardingData?.onboarding.some(
    (o) => o.step === 3 && !o.done,
  );

  const updateOnboardingMutation = useUpdateOnboarding({
    userId: user?.id!,
    stepId: 3,
  });

  useEffect(() => {
    if (shouldShowTransactionsOnboarding !== undefined) {
      const timer = setTimeout(() => {
        if (shouldShowTransactionsOnboarding) {
          setIsTransactionsOnboardingOpen(true);
          updateOnboardingMutation.mutate();
        }
      }, 1000);

      return () => clearTimeout(timer);
    }
  }, [shouldShowTransactionsOnboarding, updateOnboardingMutation]);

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

  return (
    <DrawerDialog
      title={t("onboarding.transactions.title")}
      description={t("onboarding.transactions.description")}
      onOpen={() => updateOnboardingMutation.mutate()}
      open={isTransactionsOnboardingOpen}
      onOpenChange={setIsTransactionsOnboardingOpen}
      trigger={
        <LearningTip asButton>
          {t("onboarding.transactions.triggerLabel")}
        </LearningTip>
      }
    >
      <OnboardingCarousel
        slides={onboardingSlides}
        onComplete={() => setIsTransactionsOnboardingOpen(false)}
        nextLabel={t("next")}
        completeLabel={t("got-it")}
      />
    </DrawerDialog>
  );
}
