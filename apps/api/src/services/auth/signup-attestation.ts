import { createHash, randomBytes } from 'node:crypto';

import type { AttestationCheck } from '@service/auth/app-attest';

/**
 * How the mobile app proves a sign-up comes from a genuine copy of it on a genuine device, in
 * three steps, each single-use and short-lived, all in better-auth's verification table so every
 * API replica sees them:
 *
 * 1. The app asks for a challenge for its platform (32 random bytes, five minutes).
 * 2. It attests the client data `wondermoney-signup:<challenge>:<email>` (Apple App Attest over
 *    its SHA-256, or a Play Integrity token over its SHA-256 hex as the request hash) and sends the
 *    attestation with the challenge and the address. Verifying uses the challenge up, pass or fail,
 *    and a pass answers a one-time attestation token bound to that address.
 * 3. The sign-up carries the token (`x-app-attestation`); `services/auth/signup-guard.ts` uses it
 *    up, and it admits only a sign-up for the address it was issued for.
 *
 * Only a hash of the challenge and address reaches Apple or Google, never the address itself.
 */

export type AttestationPlatform = 'android' | 'ios';

export const ATTESTATION_PLATFORMS: readonly AttestationPlatform[] = ['android', 'ios'];

/** How long a challenge waits to be attested, and an attestation token to be used. */
export const SIGNUP_ATTESTATION_LIFETIME_MS = 5 * 60 * 1000;

/**
 * A check's outcome. A refusal's reason is `challenge` (unknown, used, expired or for the other
 * platform), `unavailable` (Apple's or Google's service did not answer), `unsupported` (this
 * server does not check that platform), or what the platform check said.
 */
export type AttestationOutcome =
  | { expiresAt: Date; ok: true; token: string }
  | { ok: false; reason: string };

export type AttestationSubmission =
  | { attestation: string; challenge: string; email: string; keyId: string; platform: 'ios' }
  | { challenge: string; email: string; integrityToken: string; platform: 'android' };

export interface PlatformVerifiers {
  android?: (input: { clientData: string; integrityToken: string }) => Promise<AttestationCheck>;
  ios?: (input: { attestation: string; clientData: string; keyId: string }) => Promise<AttestationCheck>;
}

/** The subset of better-auth's internal adapter this needs: its verification values. */
export interface VerificationStore {
  /** Uses a value up: answers it and deletes it, or null when there is none or it expired. */
  consumeVerificationValue(identifier: string): Promise<null | { value: string }>;
  createVerificationValue(data: { expiresAt: Date; identifier: string; value: string }): Promise<unknown>;
}

const CHALLENGE_PREFIX = 'signup-attestation-challenge:';
const PASS_PREFIX = 'signup-attestation-pass:';
const TOKEN_PATTERN = /^[\w-]{43}$/u;

const randomToken = (): string => randomBytes(32).toString('base64url');

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

const emailDigest = (email: string): string => createHash('sha256').update(normalizeEmail(email), 'utf8').digest('hex');

/** What the app attests for one sign-up: the server's challenge and the address it signs up with. */
export function signupAttestationClientData(challenge: string, email: string): string {
  return `wondermoney-signup:${challenge}:${normalizeEmail(email)}`;
}

/** Whether `value` has the shape of a challenge or attestation token this issues (32 bytes, base64url). */
export function isAttestationToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

export async function issueAttestationChallenge(
  store: VerificationStore,
  platform: AttestationPlatform,
  now: Date = new Date(),
): Promise<{ challenge: string; expiresAt: Date }> {
  const challenge = randomToken();
  const expiresAt = new Date(now.getTime() + SIGNUP_ATTESTATION_LIFETIME_MS);
  await store.createVerificationValue({ expiresAt, identifier: `${CHALLENGE_PREFIX}${challenge}`, value: platform });
  return { challenge, expiresAt };
}

/**
 * Check an attestation against the challenge it names. The challenge is used up first, so a second
 * try with it fails whatever the first one's outcome; an unknown, used or expired challenge, or
 * one issued for the other platform, fails as `challenge`.
 */
export async function verifyAttestationSubmission(
  store: VerificationStore,
  verifiers: PlatformVerifiers,
  submission: AttestationSubmission,
  now: Date = new Date(),
): Promise<AttestationOutcome> {
  if (!isAttestationToken(submission.challenge)) return { ok: false, reason: 'challenge' };
  const issued = await store.consumeVerificationValue(`${CHALLENGE_PREFIX}${submission.challenge}`);
  if (issued?.value !== submission.platform) return { ok: false, reason: 'challenge' };

  const clientData = signupAttestationClientData(submission.challenge, submission.email);
  let check: AttestationCheck;
  if (submission.platform === 'ios') {
    if (!verifiers.ios) return { ok: false, reason: 'unsupported' };
    check = await verifiers.ios({ attestation: submission.attestation, clientData, keyId: submission.keyId });
  } else {
    if (!verifiers.android) return { ok: false, reason: 'unsupported' };
    check = await verifiers.android({ clientData, integrityToken: submission.integrityToken });
  }
  if (!check.ok) return { ok: false, reason: check.unavailable ? 'unavailable' : check.reason };

  const token = randomToken();
  const expiresAt = new Date(now.getTime() + SIGNUP_ATTESTATION_LIFETIME_MS);
  await store.createVerificationValue({ expiresAt, identifier: `${PASS_PREFIX}${token}`, value: emailDigest(submission.email) });
  return { expiresAt, ok: true, token };
}

/** Use up an attestation token for a sign-up: true only once, before it expires, and for the address it was issued for. */
export async function consumeAttestationToken(store: VerificationStore, token: string, email: string): Promise<boolean> {
  if (!isAttestationToken(token)) return false;
  const pass = await store.consumeVerificationValue(`${PASS_PREFIX}${token}`);
  return pass?.value === emailDigest(email);
}
