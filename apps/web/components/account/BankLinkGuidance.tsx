"use client";

import { ExternalLink, Info, Link2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { ENABLE_BANKING_APPLICATIONS_URL } from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";

/**
 * What a link with the person's own Enable Banking key needs before they leave for the bank. Their
 * application is a restricted (personal) one: Enable Banking shares only the accounts linked to it
 * in its Control Panel, and activating it linked the first bank. So the first link should be that
 * bank, and every later bank has to be linked there first ("Link more accounts"), or the bank
 * connects and no account reaches WonderMoney.
 */
export default function BankLinkGuidance({
  banksLinked,
  bankName,
}: {
  /** Banks this key has linked in WonderMoney so far; 0 is the first link. */
  banksLinked: number;
  bankName: string;
}) {
  const t = useTranslations("bank-link-guidance");
  const first = banksLinked === 0;
  const Icon = first ? Info : Link2;

  return (
    <Alert variant={first ? "info" : "warning"} className="gap-0">
      <Icon className="size-4" aria-hidden="true" />
      <AlertTitle className="text-foreground">
        {t(first ? "first.title" : "later.title", { bank: bankName })}
      </AlertTitle>
      <AlertDescription className="text-muted-foreground flex flex-col gap-3 text-sm">
        <p>{t(first ? "first.body" : "later.body", { bank: bankName })}</p>
        <Button asChild variant="secondary" className="min-h-11 self-start">
          <a
            href={ENABLE_BANKING_APPLICATIONS_URL}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            {t("open")}
          </a>
        </Button>
      </AlertDescription>
    </Alert>
  );
}
