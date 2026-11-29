import { useQuery } from "@tanstack/react-query";

import api from "../api";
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

export interface EmailOptOutReader {
  get: (url: string) => Promise<{ data: unknown }>;
}

const statusOf = (error: unknown) =>
  (error as { response?: { status?: unknown } } | undefined)?.response?.status;

/**
 * Reads an unsubscribe link without redeeming it: what it turns off. The GET changes nothing, so
 * mail scanners that open the page change nothing either. It runs in the visitor's browser, never
 * on the web server: the API limits this route per address, and a server-side read would put
 * every visitor on the web server's one budget. The API answers 400 for an expired or invalid
 * token; any other failure (a rate limit, an outage) is `unavailable`.
 */
export async function inspectEmailOptOut(
  token: string,
  client: EmailOptOutReader = api,
): Promise<EmailOptOutLink> {
  try {
    const { data } = await client.get(
      `/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`,
    );
    return parseEmailOptOutScope(data);
  } catch (error) {
    return statusOf(error) === 400
      ? { status: "invalid" }
      : { status: "unavailable" };
  }
}

/** The unsubscribe page's read of its link, once per page view. */
export function useEmailOptOutLink(token: string) {
  return useQuery({
    queryFn: () => inspectEmailOptOut(token),
    queryKey: ["email-opt-out", token],
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: Infinity,
  });
}
