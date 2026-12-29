import { VISIT_KEY } from "@wondermoney/shared/return-visit";

import { authClient } from "@/lib/auth/client";

/**
 * Whether the person ended the session themself in this page load. Queries still mounted while
 * a sign-out lands refetch and answer 401. The query cache still clears itself and goes to the
 * sign-in page on them, but does not report them as a lost session (`lib/query/query-client.ts`).
 * Every deliberate sign-out, and every sign-in, finishes with a full page load, which starts
 * this over.
 */
let signedOut = false;

export function markSignedOut(): void {
  signedOut = true;
  try {
    localStorage.removeItem(VISIT_KEY);
  } catch {
    // Signing out must also work with blocked storage.
  }
}

/** The sign-out failed, so the session lives on and its 401s are news again. */
export function clearSignedOut(): void {
  signedOut = false;
}

export function hasSignedOut(): boolean {
  return signedOut;
}

/**
 * `authClient.signOut()` for a sign-out the person asked for: marked before the request, and
 * unmarked when it answers an error or rejects. Resolves and rejects as `signOut()` does.
 */
export async function signOutOnPurpose(): Promise<
  Awaited<ReturnType<typeof authClient.signOut>>
> {
  markSignedOut();
  try {
    const result = await authClient.signOut();
    if (result?.error) clearSignedOut();
    return result;
  } catch (error) {
    clearSignedOut();
    throw error;
  }
}
