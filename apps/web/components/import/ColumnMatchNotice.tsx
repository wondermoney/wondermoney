"use client";

import { useState } from "react";

import AiAllowanceNotice from "@/components/assistant/AiAllowanceNotice";
import EmailVerificationNotice from "@/components/auth/EmailVerificationNotice";
import { type AiNotUsedReason, API_ERROR_CODE } from "@/lib/api/errors";

/**
 * Shown above an import's column pickers when AI would have matched the
 * columns but was not asked. An unverified email can be verified and the match
 * tried again on the same file; a used-up allowance only comes back tomorrow.
 * A reason this app does not know shows nothing.
 */
export default function ColumnMatchNotice({
  reason,
  isRetrying,
  onRetry,
}: {
  reason: AiNotUsedReason;
  isRetrying: boolean;
  /** Tries the match again; resolves to what still stands in its way, if anything. */
  onRetry: () => Promise<AiNotUsedReason | undefined>;
}) {
  const [stillUnverified, setStillUnverified] = useState(false);

  if (reason === API_ERROR_CODE.AI_ALLOWANCE_EXHAUSTED)
    return <AiAllowanceNotice columnMatch />;
  if (reason !== API_ERROR_CODE.EMAIL_VERIFICATION_REQUIRED) return null;

  const retry = async () => {
    const remaining = await onRetry();
    setStillUnverified(
      remaining === API_ERROR_CODE.EMAIL_VERIFICATION_REQUIRED,
    );
  };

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
