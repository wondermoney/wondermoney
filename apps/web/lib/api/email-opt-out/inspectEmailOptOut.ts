import { getServerApiUrl } from "@/lib/api/server-api-url";

import {
  EMAIL_OPT_OUT_CATEGORIES,
  type EmailOptOutCategory,
  type EmailOptOutLink,
} from "./types";

const isCategory = (value: unknown): value is EmailOptOutCategory =>
  (EMAIL_OPT_OUT_CATEGORIES as readonly unknown[]).includes(value);

/**
 * Reads the API's answer about a link. A category it does not know is dropped; a link whose
 * categories are all unknown still unsubscribes, and the page then names no kind.
 */
export function parseEmailOptOutScope(body: unknown): EmailOptOutLink {
  if (!body || typeof body !== "object") return { status: "unavailable" };
  const { categories, scope } = body as { categories?: unknown; scope?: unknown };
  if (scope === "all") return { scope: "all", status: "valid" };
  return {
    categories: Array.isArray(categories) ? categories.filter(isCategory) : [],
    scope: "categories",
    status: "valid",
  };
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Server-side read of an unsubscribe link for the /unsubscribe page: what it turns off, without
 * redeeming it. The GET changes nothing, so mail scanners that open the page change nothing
 * either. The API answers 400 for an expired or invalid token.
 */
export async function inspectEmailOptOut(
  token: string,
  fetcher: Fetch = fetch,
): Promise<EmailOptOutLink> {
  try {
    const response = await fetcher(
      `${getServerApiUrl()}/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`,
      { cache: "no-store", headers: { Accept: "application/json" } },
    );
    if (response.status === 400) return { status: "invalid" };
    if (!response.ok) return { status: "unavailable" };
    return parseEmailOptOutScope(await response.json());
  } catch {
    return { status: "unavailable" };
  }
}
