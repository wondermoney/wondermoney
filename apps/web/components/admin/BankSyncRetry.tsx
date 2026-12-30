"use client";

import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { RateLimitedState } from "@/components/ui/RateLimitedState";
import { useRouter } from "@/i18n/navigation";
import type { RateLimitInfo } from "@/lib/api/rate-limit";

export function BankSyncRetry({
  error,
}: {
  error: { rateLimit: RateLimitInfo };
}) {
  const t = useTranslations("adminBankSync");
  const router = useRouter();
  return (
    <PageShell>
      <PageHeader title={t("title")} />
      <RateLimitedState
        error={error}
        description={t("retry-description")}
        autoRetry={false}
        onRetry={() => router.refresh()}
      />
    </PageShell>
  );
}
