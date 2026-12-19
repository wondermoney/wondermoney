"use client";

import { Landmark } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { useLegacyBankMigrationOverview } from "@/lib/api/banking/useLegacyBankMigration";

export function LegacyBankMigrationBanner() {
  const t = useTranslations("legacy-bank-migration");
  const { data } = useLegacyBankMigrationOverview();
  if (!data || (!data.legacyAccountCount && !data.pending.length)) return null;
  return (
    <Alert>
      <Landmark aria-hidden="true" />
      <AlertTitle>{t("title")}</AlertTitle>
      <AlertDescription>
        <p>{t("description")}</p>
        <Button asChild variant="outline" size="sm" className="mt-2">
          <Link href="/settings?tab=connections">{t("open")}</Link>
        </Button>
      </AlertDescription>
    </Alert>
  );
}
