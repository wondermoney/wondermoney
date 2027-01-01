"use client";

import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";

interface PortfolioImportStepRecoveryAlertProps {
  descriptionKey: string;
  disabled?: boolean;
  onDiscard?: () => void;
  onRetry: () => void;
  primaryActionKey: string;
  secondaryActionKey?: string;
  titleKey: string;
  variant?: "default" | "warning" | "destructive";
}

export function PortfolioImportStepRecoveryAlert({
  descriptionKey,
  disabled = false,
  onDiscard,
  onRetry,
  primaryActionKey,
  secondaryActionKey,
  titleKey,
  variant = "destructive",
}: PortfolioImportStepRecoveryAlertProps) {
  const t = useTranslations();

  return (
    <Alert variant={variant === "warning" ? "warning" : variant === "destructive" ? "destructive" : undefined}>
      <AlertTitle>{t(titleKey)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <span>{t(descriptionKey)}</span>
        <div className="flex flex-col flex-wrap gap-2 sm:flex-row sm:justify-end">
          <Button className="h-auto min-h-11 whitespace-normal py-2" type="button" disabled={disabled} onClick={onRetry}>
            {t(primaryActionKey)}
          </Button>
          {onDiscard && secondaryActionKey ? (
            <Button className="h-auto min-h-11 whitespace-normal py-2" type="button" variant="secondary" onClick={onDiscard}>
              {t(secondaryActionKey)}
            </Button>
          ) : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}
