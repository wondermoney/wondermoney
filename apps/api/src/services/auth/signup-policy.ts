import type { BetterAuthPlugin } from 'better-auth';
import { APIError } from 'better-auth/api';

import type { ConfigurationSource } from '@config/configuration';
import { isOidcCallback } from '@service/auth/oidc-provider';

/**
 * Who may create an account (`SIGNUP_MODE`):
 *
 * - `open` (default): anyone.
 * - `invite`: only the person a pending household invite was sent to. A password sign-up must
 *   carry that invite's own token (`x-invite-token`, which the /join page and the app's invite
 *   link send); the typed address alone proves nothing. Google, Apple or single sign-on may rely
 *   on the address only when the provider verified it.
 * - `closed`: nobody.
 *
 * In every mode the first account on an empty instance is allowed, so whoever installs it can
 * always get in. An unrecognised value fails closed rather than open.
 */
export type SignupMode = 'closed' | 'invite' | 'open';

export interface SignupPolicyDeps {
  hasAnyUser(): Promise<boolean>;
  /** A pending, unexpired invite exists for this (normalised) address. */
  hasPendingInvite(email: string): Promise<boolean>;
  /** `token` is a pending, unexpired invite, and it was sent to this (normalised) address. */
  isPendingInviteFor(token: string, email: string): Promise<boolean>;
  /**
   * Take a transaction-scoped lock that serializes concurrent first-account sign-ups until the
   * enclosing user-creation transaction commits or rolls back. Only called when `hasAnyUser()`
   * first answers `false`, so an already-initialised instance never contends on it.
   */
  lockFirstUserSignup(): Promise<void>;
}

/** What a sign-up shows for the address it claims. */
export interface SignupProof {
  /** The identity provider verified the address (Google, Apple, OIDC); never true for a password sign-up. */
  emailVerified: boolean;
  /** The household invite token the request carried, if it carried a well-formed one. */
  inviteToken?: string;
}

/** The request header a sign-up from an invite carries the invite's token in. */
const INVITE_TOKEN_HEADER = 'x-invite-token';

/** An invite token as `household-invite.service.ts` makes them: 64 lowercase hex characters. */
const INVITE_TOKEN_PATTERN = /^[0-9a-f]{64}$/u;

export async function isSignupAllowed(
  email: string,
  deps: SignupPolicyDeps,
  env: ConfigurationSource = process.env,
  proof: SignupProof = { emailVerified: false },
): Promise<boolean> {
  const mode = resolveSignupMode(env);
  if (mode === 'open') return true;
  if (!(await deps.hasAnyUser())) {
    await deps.lockFirstUserSignup();
    if (!(await deps.hasAnyUser())) return true;
  }
  if (mode === 'closed') return false;
  const address = email.trim().toLowerCase();
  if (proof.emailVerified) return deps.hasPendingInvite(address);
  // Anyone can type an invited address, so a sign-up that has not proved it needs the invite itself.
  if (!proof.inviteToken) return false;
  return deps.isPendingInviteFor(proof.inviteToken, address);
}

/** The well-formed invite token in the sign-up request's `x-invite-token` header, if any. */
export function resolveSignupMode(env: ConfigurationSource = process.env): SignupMode {
  const value = env['SIGNUP_MODE']?.trim().toLowerCase();
  if (!value || value === 'open') return 'open';
  if (value === 'invite' || value === 'closed') return value;
  return 'closed';
}

function inviteTokenOf(context: unknown): string | undefined {
  const headers = (context as null | undefined | { headers?: { get?: (name: string) => null | string } })?.headers;
  const value = typeof headers?.get === 'function' ? headers.get(INVITE_TOKEN_HEADER) : null;
  return typeof value === 'string' && INVITE_TOKEN_PATTERN.test(value) ? value : undefined;
}

/**
 * The better-auth plugin that enforces `SIGNUP_MODE` on every way of creating an account
 * (email/password, Google, Apple, OIDC): all of them create the user row, so the gate is that
 * row's `create.before` hook.
 *
 * `OIDC_AUTO_SIGNUP` lifts the gate for one path only: an account created by the OIDC callback.
 * The identity provider then decides who gets in (`OIDC_ALLOWED_GROUPS`); a password sign-up on
 * the same server stays under `SIGNUP_MODE`.
 */
export function signupPolicy({
  deps,
  env = process.env,
  oidc,
}: {
  deps: SignupPolicyDeps;
  env?: ConfigurationSource;
  oidc?: null | { readonly autoSignup: boolean };
}): BetterAuthPlugin {
  return {
    id: 'signup-policy',
    init: () => ({
      options: {
        databaseHooks: {
          user: {
            create: {
              before: async (user, context) => {
                if (oidc?.autoSignup && isOidcCallback(context)) {
                  // Serialize against a racing non-OIDC first-user signup on an empty server so
                  // the non-OIDC request cannot observe the empty table before this commit lands.
                  if (resolveSignupMode(env) !== 'open' && !(await deps.hasAnyUser())) {
                    await deps.lockFirstUserSignup();
                  }
                  return { data: user };
                }
                const proof: SignupProof = { emailVerified: user.emailVerified, inviteToken: inviteTokenOf(context) };
                if (!(await isSignupAllowed(user.email, deps, env, proof))) {
                  throw new APIError('FORBIDDEN', { code: 'SIGNUP_DISABLED', message: 'Sign-up is not open on this server.' });
                }
                return { data: user };
              },
            },
          },
        },
      },
    }),
  };
}
