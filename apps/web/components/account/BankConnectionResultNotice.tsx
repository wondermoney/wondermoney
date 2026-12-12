"use client";

import { CheckCircle2, CircleX, ExternalLink, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { ENABLE_BANKING_APPLICATIONS_URL } from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import type { BankConnectionResult } from "@/lib/account/bank-account-sync-return-marker";

const PRESENTATION = {
  success: {
    Icon: CheckCircle2,
    variant: "success",
    role: "status",
    title: "bank-connection-return-success-title",
    description: "bank-connection-return-success-description",
  },
  error: {
    Icon: CircleX,
    variant: "destructive",
    role: "alert",
    title: "bank-connection-return-error-title",
    description: "bank-connection-return-error-description",
  },
  // The consent went through but no account was shared: usually a bank not yet linked to the
  // person's restricted Enable Banking application.
  no_accounts: {
    Icon: TriangleAlert,
    variant: "warning",
    role: "alert",
    title: "bank-connection-return-no-accounts-title",
    description: "bank-connection-return-no-accounts-description",
  },
} as const;

/** The outcome of a bank connection, for a page that has no richer state to show. */
export default function BankConnectionResultNotice({
  result,
}: {
  result: BankConnectionResult;
}) {
  const t = useTranslations();
  const { Icon, variant, role, title, description } = PRESENTATION[result];

  return (
    <Alert variant={variant} role={role} className="gap-0">
      <Icon className="size-4" aria-hidden="true" />
      <AlertTitle className="text-foreground">{t(title)}</AlertTitle>
      <AlertDescription className="text-muted-foreground flex flex-col gap-3 text-sm">
        <p>{t(description)}</p>
        {result === "no_accounts" ? (
          <Button asChild variant="secondary" className="min-h-11 self-start">
            <a
              href={ENABLE_BANKING_APPLICATIONS_URL}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              {t("bank-link-guidance.open")}
            </a>
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
