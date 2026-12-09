import type { AnalyticsEventProperties } from "@wondermoney/shared/analytics";

import {
  API_ERROR_CODE,
  getApiErrorCode,
  isAiAllowanceExhaustedError,
  isEmailVerificationRequiredError,
} from "@/lib/api/errors";
import { classifyAppError, getErrorStatusCode } from "@/lib/errors/app-error";

type Failure = AnalyticsEventProperties<"import_failed">;

/** Lossy by design: nothing from the error itself reaches analytics. */
export function importFailureReason(
  error: unknown,
  phase: NonNullable<Failure["phase"]>,
): NonNullable<Failure["reason"]> {
  const status = getErrorStatusCode(error);
  if (status === 413) return "size_limit";
  if (phase !== "file_put") {
    if (isEmailVerificationRequiredError(error)) return "verification_required";
    if (isAiAllowanceExhaustedError(error)) return "allowance_exhausted";
    if (getApiErrorCode(error) === API_ERROR_CODE.STATEMENT_TOO_LARGE)
      return "size_limit";
  }
  const category = classifyAppError(error);
  if (category === "rate-limit") return "rate_limited";
  if (category === "network") return "network";
  if (phase === "file_put" && status !== undefined) return "storage";
  return "unknown";
}
