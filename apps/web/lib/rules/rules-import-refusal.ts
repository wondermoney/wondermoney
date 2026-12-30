import {
  API_ERROR_CODE,
  getApiErrorCode,
  getPositiveErrorDetail,
} from "@/lib/api/errors";

/** Why a rules file was refused, as a message under `rules.import`. */
export interface RulesImportRefusal {
  key:
    | "file-invalid"
    | "file-rule-invalid"
    | "file-too-large"
    | "file-too-many-rules"
    | "file-version"
    | "limit-reached";
  values?: Record<string, number>;
}

/**
 * What to say when the API refuses a rules file for a reason people can act on,
 * or null for any other error, and for one from a server that sends no code.
 */
export function rulesImportRefusal(error: unknown): RulesImportRefusal | null {
  const max = getPositiveErrorDetail(error, "max");
  const position = getPositiveErrorDetail(error, "position");
  switch (getApiErrorCode(error)) {
    case API_ERROR_CODE.RULE_FILE_INVALID:
      return { key: "file-invalid" };
    case API_ERROR_CODE.RULE_FILE_TOO_LARGE:
      return { key: "file-too-large" };
    case API_ERROR_CODE.RULE_FILE_VERSION_UNSUPPORTED:
      return { key: "file-version" };
    case API_ERROR_CODE.RULE_FILE_TOO_MANY_RULES:
      return max ? { key: "file-too-many-rules", values: { max } } : null;
    case API_ERROR_CODE.RULE_FILE_RULE_INVALID:
      return position
        ? { key: "file-rule-invalid", values: { position } }
        : null;
    case API_ERROR_CODE.RULE_LIMIT_REACHED:
      return max ? { key: "limit-reached", values: { max } } : null;
    default:
      return null;
  }
}
