import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ExampleShell } from "@/components/example/ExampleShell";
import { requireServerAuth } from "@/lib/auth/server-auth";
import { PrivacyModeBoundary } from "@/lib/privacy/PrivacyModeBoundary";
import { createMetadata } from "@/lib/utils/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "exampleData" });
  return createMetadata({ description: t("bar"), title: t("label") });
}

/**
 * Example data, outside the app's own layout: that one reads the person's household, and sends
 * someone who has not finished the first run back to it.
 */
export default async function ExampleLayout({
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
      <ExampleShell>{children}</ExampleShell>
    </PrivacyModeBoundary>
  );
}
