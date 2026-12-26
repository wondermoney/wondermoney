"use client";

import { Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import useOnboarding from "@/lib/api/user/useOnboarding";
import useUpdateOnboarding from "@/lib/api/user/useUpdateOnboarding";
import { useUser } from "@/lib/auth/user-context";
import {
  PREVIEW_ACCOUNTS,
  PREVIEW_MONTH,
  PREVIEW_SPENDING,
  PREVIEW_TOTAL_BALANCE,
} from "@/lib/preview/sample-accounts";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";

import { DrawerDialog } from "../ui/dialog-responsive";
import { LearningTip } from "../ui/learning-tip";
import { OnboardingCarousel } from "./OnboardingCarousel";
import {
  TourPanel,
  TourSpending,
  TourStats,
  TourTransactions,
  useRoundSampleMoney,
} from "./tour-parts";

function BalanceOverviewPreview() {
  const t = useTranslations();
  const formatSample = useSampleMoney();
  const money = useRoundSampleMoney();

  // Shares the one preview fixture with the empty accounts page, so both
  // describe the same fictional person.
  return (
    <div className="divide-border border-border bg-card divide-y rounded-lg border">
      <div className="p-4">
        <p className="text-muted-foreground text-xs">{t("total-balance")}</p>
        <p className="mt-1 font-mono text-2xl font-semibold break-words">
          {formatSample(PREVIEW_TOTAL_BALANCE)}
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          <span className="text-success-text font-mono font-medium">
            {money(PREVIEW_MONTH.saved, { signDisplay: "exceptZero" })}
          </span>{" "}
          <span>{t("accounts-overview-lead.change-1m")}</span>
        </p>
      </div>
      {PREVIEW_ACCOUNTS.map((account) => (
        <div
          key={account.institution}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="bg-muted flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
              <Wallet className="text-muted-foreground h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                {t(`onboarding.samples.accounts.${account.nameKey}`)}
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {account.institution}
              </p>
            </div>
          </div>
          <span className="ml-auto shrink-0 font-mono text-sm font-medium whitespace-nowrap tabular-nums">
            {formatSample(account.balance)}
          </span>
        </div>
      ))}
    </div>
  );
}

function MetricsPreview() {
  const t = useTranslations();
  const money = useRoundSampleMoney();

  return (
    <div className="space-y-3">
      <TourPanel>
        <TourStats
          stats={[
            { label: t("inflow"), value: money(PREVIEW_MONTH.income) },
            { label: t("outflow"), value: money(PREVIEW_MONTH.spent) },
            {
              label: t("accounts-overview-lead.saved"),
              value: money(PREVIEW_MONTH.saved),
            },
          ]}
        />
      </TourPanel>
      <TourPanel title={t("balance-growth")}>
        <svg
          aria-hidden="true"
          className="text-primary h-16 w-full"
          viewBox="0 0 200 50"
          fill="none"
        >
          <path
            d="M0 40 C20 38, 40 35, 60 30 C80 25, 100 28, 120 22 C140 16, 160 12, 180 8 L200 5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M0 40 C20 38, 40 35, 60 30 C80 25, 100 28, 120 22 C140 16, 160 12, 180 8 L200 5 L200 50 L0 50Z"
            fill="currentColor"
            fillOpacity="0.08"
          />
        </svg>
      </TourPanel>
    </div>
  );
}

function SpendingCategoriesPreview() {
  const t = useTranslations();

  return (
    <div className="space-y-3">
      <TourPanel title={t("spending-by-category")}>
        <TourSpending
          rows={PREVIEW_SPENDING.map((row) => ({
            ...row,
            share: row.amount / PREVIEW_MONTH.spent,
          }))}
        />
      </TourPanel>
      <TourPanel title={t("last-transactions")}>
        <TourTransactions limit={3} />
      </TourPanel>
    </div>
  );
}

export function AccountsOnboarding() {
  const t = useTranslations();
  const user = useUser();
  const { data: onboardingData } = useOnboarding(user?.id);
  const [isAccountsOnboardingOpen, setIsAccountsOnboardingOpen] =
    useState(false);

  const shouldShowAccountsOnboarding = onboardingData?.onboarding.some(
    (o) => o.step === 2 && !o.done,
  );

  const updateOnboardingMutation = useUpdateOnboarding({
    userId: user?.id!,
    stepId: 2,
  });

  useEffect(() => {
    if (shouldShowAccountsOnboarding !== undefined) {
      const timer = setTimeout(() => {
        if (shouldShowAccountsOnboarding) {
          setIsAccountsOnboardingOpen(true);
          updateOnboardingMutation.mutate();
        }
      }, 1000);

      return () => clearTimeout(timer);
    }
  }, [shouldShowAccountsOnboarding, updateOnboardingMutation]);

  const onboardingSlides = [
    {
      preview: <BalanceOverviewPreview />,
      content: t("onboarding.accounts.content1"),
    },
    {
      preview: <MetricsPreview />,
      content: t("onboarding.accounts.content2"),
    },
    {
      preview: <SpendingCategoriesPreview />,
      content: t("onboarding.accounts.content3"),
    },
  ];

  return (
    <DrawerDialog
      title={t("onboarding.accounts.title")}
      description={t("onboarding.accounts.description")}
      onOpen={() => {
        updateOnboardingMutation.mutate();
      }}
      open={isAccountsOnboardingOpen}
      onOpenChange={setIsAccountsOnboardingOpen}
      trigger={
        <LearningTip asButton>
          {t("onboarding.accounts.triggerLabel")}
        </LearningTip>
      }
    >
      <OnboardingCarousel
        slides={onboardingSlides}
        onComplete={() => setIsAccountsOnboardingOpen(false)}
        nextLabel={t("next")}
        completeLabel={t("got-it")}
      />
    </DrawerDialog>
  );
}
