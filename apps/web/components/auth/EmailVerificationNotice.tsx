"use client";

import { MailCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { useResendVerificationEmail } from "@/lib/auth/useResendVerificationEmail";

/** An import whose columns AI could match once the email is verified. */
interface ColumnMatch {
  /** Asks for the match again. */
  onRetry: () => void;
  isRetrying: boolean;
  /** The last try found the email still unverified. */
  stillUnverified: boolean;
}

/**
 * Shown where an AI feature answered `email_verification_required`: the
 * account has to follow its verification link first. Offers to resend it.
 * With `columnMatch`, the feature is AI column matching in an import, which
 * carries on without it: the notice says so and offers to match again.
 */
export default function EmailVerificationNotice({
  columnMatch,
}: {
  columnMatch?: ColumnMatch;
}) {
  const t = useTranslations("emailVerification");
  const { email, resend, state } = useResendVerificationEmail();

  return (
    <Alert variant="info" data-testid="email-verification-notice">
      <MailCheck className="size-4" />
      <AlertDescription className="space-y-3">
        <p>
          {email
            ? t(columnMatch ? "columnsMessage" : "message", { email })
            : t(columnMatch ? "columnsMessageNoEmail" : "messageNoEmail")}
        </p>
        {state === "sent" ? <p role="status">{t("sent")}</p> : null}
        {state !== "sent" || columnMatch ? (
          <div className="flex flex-wrap items-center gap-3">
            {state !== "sent" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={state === "sending"}
                onClick={() => void resend()}
              >
                {t("resend")}
              </Button>
            ) : null}
            {columnMatch ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={columnMatch.isRetrying}
                disabled={columnMatch.isRetrying}
                onClick={columnMatch.onRetry}
              >
                {t("retryColumns")}
              </Button>
            ) : null}
            {state === "failed" ? <span role="alert">{t("failed")}</span> : null}
          </div>
        ) : null}
        {columnMatch?.stillUnverified && !columnMatch.isRetrying ? (
          <p role="alert">{t("notVerifiedYet")}</p>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
