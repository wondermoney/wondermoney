import {
  type AnalyticsEventProperties,
  importReasonFromReadCode,
  importReasonFromStatus,
} from "@wondermoney/shared/analytics";

import {
  API_ERROR_CODE,
  getApiErrorCode,
  isAiAllowanceExhaustedError,
  isEmailVerificationRequiredError,
} from "@/lib/api/errors";
import { classifyAppError, getErrorStatusCode } from "@/lib/errors/app-error";

type Failure = AnalyticsEventProperties<"import_failed">;

/**
 * Why a request of an import failed, by the phase or step it belongs to. Lossy by design: nothing
 * from the error itself reaches analytics, only its status and the codes the API fixes.
 */
export function importFailureReason(
  error: unknown,
  at: NonNullable<Failure["phase"]> | Exclude<Failure["step"], "upload">,
): NonNullable<Failure["reason"]> {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ECONNABORTED" || code === "ETIMEDOUT") return "timeout";
  const status = getErrorStatusCode(error);
  if (status === 413) return "size_limit";
  if (at !== "file_put") {
    if (isEmailVerificationRequiredError(error)) return "verification_required";
    if (isAiAllowanceExhaustedError(error)) return "allowance_exhausted";
    const code = getApiErrorCode(error);
    if (code === API_ERROR_CODE.STATEMENT_TOO_LARGE) return "size_limit";
    if (code === API_ERROR_CODE.FEATURE_DISABLED) return "feature_disabled";
    const stated = importReasonFromReadCode(code);
    if (stated) return stated;
  }
  const category = classifyAppError(error);
  if (category === "rate-limit") return "rate_limited";
  if (category === "network") return "network";
  // Storage answers a file PUT, not the API: any refusal there is storage's.
  if (at === "file_put") return status === undefined ? "unknown" : "storage";
  const step = at === "presign" || at === "import_start" ? "upload" : at;
  return importReasonFromStatus(status, step) ?? "unknown";
}
