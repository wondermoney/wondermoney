"use client";

import { useTranslations } from "next-intl";
import type { Ref } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";

interface PortfolioImportStepRecoveryAlertProps {
  descriptionKey: string;
  disabled?: boolean;
  /** What is missing, in place of the description while there is any. */
  missingMessageKeys?: string[];
  onDiscard?: () => void;
  onRetry: () => void;
  primaryActionKey: string;
  /** With it the notice can take the focus. */
  ref?: Ref<HTMLDivElement>;
  secondaryActionKey?: string;
  titleKey: string;
  variant?: "default" | "warning" | "destructive";
}

/** What a column mapping still needs, one line each. */
export function PortfolioImportMissingFields({ messageKeys }: { messageKeys: string[] }) {
  const t = useTranslations();

  return (
    <ul className="flex list-disc flex-col gap-1 pl-4 text-sm leading-6">
      {messageKeys.map((messageKey) => (
        <li key={messageKey}>{t(messageKey)}</li>
      ))}
    </ul>
  );
}

export function PortfolioImportStepRecoveryAlert({
  descriptionKey,
  disabled = false,
  missingMessageKeys = [],
  onDiscard,
  onRetry,
  primaryActionKey,
  ref,
  secondaryActionKey,
  titleKey,
  variant = "destructive",
}: PortfolioImportStepRecoveryAlertProps) {
  const t = useTranslations();

  // The ring is drawn inside the border: the step scrolls, and would cut off one around it.
  return (
    <Alert ref={ref} className="-outline-offset-2" tabIndex={ref ? -1 : undefined} variant={variant === "warning" ? "warning" : variant === "destructive" ? "destructive" : undefined}>
      <AlertTitle>{t(titleKey)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        {missingMessageKeys.length > 0 ? (
          <PortfolioImportMissingFields messageKeys={missingMessageKeys} />
        ) : (
          <span>{t(descriptionKey)}</span>
        )}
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
