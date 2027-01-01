import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getBudgetEditorApi } from "@/lib/budget/budget-write-access";
import { PrivacyModeBoundary } from "@/lib/privacy/PrivacyModeBoundary";
import { createMetadata } from "@/lib/utils/metadata";

export const generateMetadata = async ({
  params,
}: {
  params: Promise<{ locale: string }>;
}) => {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "navigation" });

  return createMetadata({ title: t("budgets"), description: t("budgets") });
};

export default async function PageLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  await getBudgetEditorApi(locale);

  return <PrivacyModeBoundary>{children}</PrivacyModeBoundary>;
}
