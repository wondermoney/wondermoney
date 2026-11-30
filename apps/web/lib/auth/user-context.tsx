"use client";

import { authClient } from "@/lib/auth/client";

// better-auth's useSession() hook works standalone (it reads from a nanostore
// store, no React context required), so this provider is a passthrough. Kept
// as a component so `app/providers.tsx` keeps a stable provider boundary.
export function AuthUserProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}

export function useUser() {
  const { data } = authClient.useSession();
  const user = data?.user;

  if (!user) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    email_confirmed_at: user.emailVerified
      ? new Date(user.createdAt ?? 0).toISOString()
      : null,
  };
}

/** Whether better-auth has a session yet: `pending` until its first answer. */
export function useSessionStatus(): "pending" | "signed-in" | "signed-out" {
  const { data, isPending } = authClient.useSession();
  if (data?.user) return "signed-in";
  return isPending ? "pending" : "signed-out";
}
