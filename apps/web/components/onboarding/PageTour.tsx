"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { type TourFeature, useDiscovery } from "@/lib/analytics/use-discovery";
import useOnboarding from "@/lib/api/user/useOnboarding";
import useUpdateOnboarding from "@/lib/api/user/useUpdateOnboarding";
import { useUser } from "@/lib/auth/user-context";

import { DrawerDialog } from "../ui/dialog-responsive";
import { LearningTip } from "../ui/learning-tip";
import { OnboardingCarousel, type OnboardingSlide } from "./OnboardingCarousel";

const tours = {
  accounts: { stepId: 2, copy: "accounts" },
  transactions: { stepId: 3, copy: "transactions" },
  budget_month: { stepId: 4, copy: "budgets-monthly" },
  budget_year: { stepId: 5, copy: "budgets-yearly" },
} as const;

export function PageTour({
  feature,
  slides,
}: {
  feature: TourFeature;
  slides: OnboardingSlide[];
}) {
  const t = useTranslations();
  const { stepId, copy } = tours[feature];
  const user = useUser();
  const { data } = useOnboarding(user?.id);
  const [open, setOpen] = useState(false);
  const unseen = data?.onboarding.some((o) => o.step === stepId && !o.done);
  const seen = useUpdateOnboarding({ userId: user?.id!, stepId });
  const { observe, record } = useDiscovery(feature, open);

  // The saved step still means opened, including an automatic opening.
  useEffect(() => {
    if (!unseen) return;
    const timer = setTimeout(() => {
      setOpen(true);
      seen.mutate();
    }, 1000);
    return () => clearTimeout(timer);
  }, [unseen, seen]);

  return (
    <DrawerDialog
      title={t(`onboarding.${copy}.title`)}
      description={t(`onboarding.${copy}.description`)}
      onOpen={() => seen.mutate()}
      open={open}
      onOpenChange={setOpen}
      onClose={() => record("dismissed")}
      trigger={
        <LearningTip asButton>
          {t(`onboarding.${copy}.triggerLabel`)}
        </LearningTip>
      }
    >
      <OnboardingCarousel
        ref={observe}
        slides={slides}
        onNext={() => record("clicked")}
        onComplete={() => {
          record("completed");
          setOpen(false);
        }}
        nextLabel={t("next")}
        completeLabel={t("got-it")}
      />
    </DrawerDialog>
  );
}
