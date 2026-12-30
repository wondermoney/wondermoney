import { createHash } from 'node:crypto';

/**
 * Lets a client match a successful join to a fresh authenticated read without keeping
 * the invitation, a household identifier or any of the session credentials. Never used
 * for authorization. A new sign-in, person or household invalidates the match.
 */
export function joinScope(sessionId: string | undefined, appuserKey: number, tenantKey: number): string | undefined {
  if (!sessionId) return undefined;
  return createHash('sha256').update(`household-join:${sessionId}:${appuserKey}:${tenantKey}`).digest('hex');
}
