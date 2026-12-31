import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";

import { BankSyncHealthView } from "@/components/admin/BankSyncHealthView";
import { BankSyncRetry } from "@/components/admin/BankSyncRetry";
import AppShell from "@/components/layout/AppShell";
import { getAdminBankSync } from "@/lib/api/admin/bank-sync-health";
import { getServerApi } from "@/lib/api/api-server";
import { PrivacyModeBoundary } from "@/lib/privacy/PrivacyModeBoundary";
import { createMetadata } from "@/lib/utils/metadata";

/** Read once per request, for the title and the page. */
const loadBankSync = cache(async (locale: string) =>
  getAdminBankSync(await getServerApi(locale)),
);

export const generateMetadata = async ({
  params,
}: {
  params: Promise<{ locale: string }>;
}) => {
  const { locale } = await params;
  // A title of its own would tell a non-admin that the page exists.
  if (!(await loadBankSync(locale))) return {};
  const t = await getTranslations({ locale, namespace: "adminBankSync" });

  return createMetadata({ title: t("title"), description: t("title") });
};

/**
 * Instance admins only. The API decides: it answers 404 to anyone who is not
 * an instance admin, and so does this page, through the locale-level not-found
 * boundary an unknown URL reaches. That is why the route sits outside
 * `(full-layout)`: inside it, a non-admin would get the 404 inside the app
 * shell, which an unknown URL never does, and could tell the page exists.
 * `getServerApi` makes the authoritative session check first.
 */
export default async function AdminBankSyncPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const data = await loadBankSync(locale);
  if (!data) notFound();

  return (
    <PrivacyModeBoundary>
      <AppShell>
        {"rateLimit" in data ? (
          <BankSyncRetry error={data} />
        ) : (
          <BankSyncHealthView health={data.health} failing={data.failing} />
        )}
      </AppShell>
    </PrivacyModeBoundary>
  );
}
