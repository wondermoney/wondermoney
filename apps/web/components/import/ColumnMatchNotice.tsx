"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import AiAllowanceNotice from "@/components/assistant/AiAllowanceNotice";
import EmailVerificationNotice from "@/components/auth/EmailVerificationNotice";
import { Alert, AlertDescription } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { type AiNotUsedReason, API_ERROR_CODE } from "@/lib/api/errors";

/**
 * What stands between a file and its matched columns: why AI was not asked, a
 * new try that got no answer (`match_failed`), or columns that are set but
 * whose rows could not be read (`read_failed`).
 */
export type ColumnMatchProblem =
  | AiNotUsedReason
  | "match_failed"
  | "read_failed";

/**
 * Shown above an import's column pickers when AI would have matched the
 * columns but was not asked, or did not manage to. An unverified email can be verified and the match
 * tried again on the same file; a used-up allowance only comes back tomorrow.
 * A failure can be tried again.
 */
export default function ColumnMatchNotice({
  problem,
  isRetrying,
  onRetry,
}: {
  problem: ColumnMatchProblem;
  isRetrying: boolean;
  /** Tries again; resolves to what still stands in the way, if anything. */
  onRetry: () => Promise<ColumnMatchProblem | undefined>;
}) {
  const t = useTranslations();
  const [stillUnverified, setStillUnverified] = useState(false);

  if (problem === API_ERROR_CODE.AI_ALLOWANCE_EXHAUSTED)
    return <AiAllowanceNotice columnMatch />;

  const retry = async () => {
    const remaining = await onRetry();
    setStillUnverified(
      remaining === API_ERROR_CODE.EMAIL_VERIFICATION_REQUIRED,
    );
  };

  if (problem === "match_failed" || problem === "read_failed") {
    return (
      <Alert data-testid="column-match-failed">
        <AlertDescription className="space-y-3">
          <p>
            {t(
              problem === "match_failed"
                ? "import-columns-match-failed"
                : "import-columns-read-failed",
            )}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={isRetrying}
            disabled={isRetrying}
            onClick={() => void retry()}
          >
            {t(
              problem === "match_failed"
                ? "emailVerification.retryColumns"
                : "import-columns-read-again",
            )}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <EmailVerificationNotice
      columnMatch={{
        isRetrying,
        onRetry: () => void retry(),
        stillUnverified,
      }}
    />
  );
}
