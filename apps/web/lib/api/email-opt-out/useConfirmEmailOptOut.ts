import { useMutation } from "@tanstack/react-query";

import api from "../api";

export interface EmailOptOutClient {
  post: (url: string, body: Record<string, string>) => Promise<unknown>;
}

/**
 * Redeems an unsubscribe link: the RFC 8058 one-click POST that mail apps send for
 * `List-Unsubscribe`, here sent by the page's button. It needs no session, and it turns off
 * only what the link names.
 */
export async function confirmEmailOptOut(
  token: string,
  client: EmailOptOutClient = api,
): Promise<void> {
  await client.post(
    `/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`,
    { "List-Unsubscribe": "One-Click" },
  );
}

/** Whether the API refused the link itself (expired or invalid), rather than failing to answer. */
export function isRefusedEmailOptOutLink(error: unknown): boolean {
  return (
    (error as { response?: { status?: unknown } } | undefined)?.response
      ?.status === 400
  );
}

export default function useConfirmEmailOptOut() {
  return useMutation({
    mutationFn: (token: string) => confirmEmailOptOut(token),
  });
}
