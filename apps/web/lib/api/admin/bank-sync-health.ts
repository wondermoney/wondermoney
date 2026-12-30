import { type AxiosInstance, isAxiosError } from "axios";

import { getRateLimitInfo, type RateLimitInfo } from "../rate-limit";

/**
 * Instance-wide bank sync health, read by an instance admin
 * (`GET /v1/admin/bank-sync/health` and `/failing`). Aggregates only: the API
 * returns no person, household, account or connection identifiers.
 */
/** `revoked`: the provider refused the stored access (a SimpleFIN connection), so it needs a new one. */
export type BankConnectionStatus =
  "authorized" | "created" | "error" | "expired" | "linked" | "revoked";

export interface BankSyncInstitutionLabel {
  country: string | null;
  id: string;
  name: string | null;
}

export interface BankSyncErrorCodeCount {
  errorCode: string;
  incidents: number;
}

export interface BankSyncInstitutionHealth {
  attempts: number;
  failed: number;
  failingConnections: number;
  institution: BankSyncInstitutionLabel;
  needsAttention: boolean;
  partial: number;
  provider: string | null;
  succeeded: number;
  successRate: number | null;
}

export interface BankSyncHealth {
  connections: {
    /** `revoked` is absent on an API older than SimpleFIN. */
    byStatus: Record<Exclude<BankConnectionStatus, "revoked">, number> &
      Partial<Record<"revoked", number>>;
    failing: number;
    total: number;
  };
  failingThresholdHours: number;
  generatedAt: string;
  incidentsByErrorCode: {
    last7Days: BankSyncErrorCodeCount[];
    last24Hours: BankSyncErrorCodeCount[];
  };
  institutions: BankSyncInstitutionHealth[];
  successRateWindowDays: number;
}

export interface FailingBankConnection {
  errorCode: string | null;
  failingSince: string;
  institution: BankSyncInstitutionLabel;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  provider: string;
  status: BankConnectionStatus;
}

export interface FailingBankConnections {
  connections: FailingBankConnection[];
  generatedAt: string;
  thresholdHours: number;
}

export interface AdminBankSync {
  failing: FailingBankConnections;
  health: BankSyncHealth;
}

/**
 * The limiter runs before the admin gate. A 429 alone cannot prove access.
 * Wait for both reads so a fast refusal cannot mask the other endpoint's 404.
 */
export async function getAdminBankSync(
  api: AxiosInstance,
): Promise<AdminBankSync | { rateLimit: RateLimitInfo } | null> {
  const [health, failing] = await Promise.allSettled([
    api.get<BankSyncHealth>("/v1/admin/bank-sync/health"),
    api.get<FailingBankConnections>("/v1/admin/bank-sync/failing"),
  ]);
  if (health.status === "fulfilled" && failing.status === "fulfilled") {
    return { failing: failing.value.data, health: health.value.data };
  }

  const errors = [health, failing].flatMap((read) =>
    read.status === "rejected" ? [read.reason as unknown] : [],
  );
  if (
    errors.some(
      (error) => isAxiosError(error) && error.response?.status === 404,
    )
  )
    return null;

  const limits = errors.map((error) => {
    const info = getRateLimitInfo(error);
    if (!info) throw error;
    return info;
  });
  if (errors.length === 2) {
    // Neither endpoint reached its gate. Ask for the current session's own
    // capability. A missing field (including older APIs) cannot authorize it.
    const response = await api
      .get<{ profile: { instanceAdmin?: boolean } }>("/v1/user/me/profile", {
        params: { include: "instanceAdmin" },
      })
      .catch((error: unknown) => {
        if (isAxiosError(error)) return null;
        throw error;
      });
    if (response?.data?.profile?.instanceAdmin !== true) return null;
  }
  // Keep the response body, headers and any partial bank data on the server.
  const { retryAfterSeconds, retryAfterMs, retryAfterKnown } = limits.reduce(
    (a, b) => (a.retryAfterMs >= b.retryAfterMs ? a : b),
  );
  return { rateLimit: { retryAfterSeconds, retryAfterMs, retryAfterKnown } };
}
