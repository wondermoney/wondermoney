"use client";

import { useCallback, useState } from "react";

import { authClient } from "@/lib/auth/client";
import { useUser } from "@/lib/auth/user-context";

export type ResendVerificationState = "idle" | "sending" | "sent" | "failed";

/**
 * Re-sends better-auth's verification link. A signed-in prompt uses the session address.
 * During account recovery the person enters their address and may carry on to a saved destination.
 */
export function useResendVerificationEmail() {
  const email = useUser()?.email ?? null;
  const [state, setState] = useState<ResendVerificationState>("idle");

  const resend = useCallback(async (options?: { callbackURL?: string; email: string }) => {
    const address = options?.email ?? email;
    if (!address) {
      setState("failed");
      return;
    }
    setState("sending");
    try {
      const { error } = await authClient.sendVerificationEmail({
        email: address,
        ...(options?.callbackURL ? { callbackURL: options.callbackURL } : {}),
      });
      setState(error ? "failed" : "sent");
    } catch {
      setState("failed");
    }
  }, [email]);

  return { email, resend, state };
}
