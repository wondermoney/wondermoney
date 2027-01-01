import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import FirstRunOnboardingRouteShell from "@/components/onboarding/first-run/FirstRunOnboardingRouteShell";
import { requireServerAuth } from "@/lib/auth/server-auth";
import { PrivacyModeBoundary } from "@/lib/privacy/PrivacyModeBoundary";
import { createMetadata } from "@/lib/utils/metadata";

/** Every step has the first step's heading as its title. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({
    locale,
    namespace: "onboarding.firstRun.welcome",
  });
  return createMetadata({
    description: t("headline"),
    title: t("headline"),
  });
}

export default async function OnboardingLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  await requireServerAuth(locale);

  return (
    <PrivacyModeBoundary>
      <FirstRunOnboardingRouteShell>{children}</FirstRunOnboardingRouteShell>
    </PrivacyModeBoundary>
  );
}
