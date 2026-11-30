import type { EntityManager } from '@mikro-orm/postgresql';

import { AppuserAccountType } from '@entity/Appuser';
import { describeUserAgent, deviceKey } from '@service/auth/sign-in-device';
import {
  findSecurityRecipient,
  type SecurityEmailProvider,
  type SecurityEmailResult,
  sendSecurityEmailOnce,
} from '@service/email/security-email.service';

/**
 * The devices an account signs in from (`sign_in_device`), and the security email for a sign-in
 * from one it has not been used on recently.
 *
 * A device is the coarse kind the user agent names (`describeUserAgent`): Firefox on Windows, the
 * mobile app on iOS. A sign-in from a kind the account already has is quiet; one from a new kind is
 * recorded and emailed about. A user agent that names nothing (`unknown`) is never recorded, so a
 * sign-in from one is always emailed about.
 *
 * The one quiet exception is the account's baseline (`appuser.sign_in_devices_baselined_at`): the
 * first time its devices are recorded, after the security emails were released, the devices of its
 * sessions from the last 30 days count as already used, and when there are none the signing-in
 * device itself does. The sign-up's own session comes before the account exists, so it is never
 * emailed about. The baseline is taken once: the retention purge forgets a device 30 days after it
 * was last seen, and an account left unused that long has none left, but its next sign-in, from
 * any device, is emailed about. A session refresh marks its device seen, so one in daily use stays
 * known.
 */

/** A device in use on the account. */
export interface SignInDeviceInput {
  authUserId: string;
  now: Date;
  /** The user agents of the account's other sessions from the last 30 days; read only for its baseline. */
  recentSessionUserAgents: () => Promise<readonly (null | string | undefined)[]>;
  userAgent: null | string | undefined;
}

/**
 * `new`: a kind of device the account had not been used on (recently), recorded now, or an unknown
 * one. `baseline`: the account's first device, recorded quietly. `known`: seen before.
 * `no-account`: no account to record it for yet (the sign-up's first session, before the auth
 * callback sets it up), or the demo account.
 */
export type SignInDeviceOutcome = 'baseline' | 'known' | 'new' | 'no-account';

export interface SignInInput extends SignInDeviceInput {
  /** The new session's id: the email's key, so a hook that runs again for it sends nothing more. */
  sessionId: string;
}

const UNKNOWN_DEVICE = deviceKey(undefined);

const knownCount = async (em: EntityManager, appuserKey: number): Promise<number> => {
  const row = await em.getConnection().execute<{ count: number | string }>(
    'select count(*) as "count" from "sign_in_device" where "appuser_key" = ?',
    [appuserKey],
    'get',
  ) as undefined | { count: number | string };
  return Number(row?.count ?? 0);
};

/** Records `device` for the account (never `unknown`); true when it was not there before. */
const insertDevice = async (em: EntityManager, appuserKey: number, device: string, now: Date): Promise<boolean> => {
  if (device === UNKNOWN_DEVICE) return false;
  const inserted = await em.getConnection().execute<{ key: number }>(
    `insert into "sign_in_device" ("appuser_key", "device", "last_seen_at", "created_at", "updated_at")
     values (?, ?, ?, ?, ?)
     on conflict ("appuser_key", "device") do nothing returning "sign_in_device_key" as "key"`,
    [appuserKey, device, now, now, now],
    'get',
  ) as undefined | { key: number };
  return Boolean(inserted);
};

const markSeen = (em: EntityManager, appuserKey: number, device: string, now: Date) =>
  em.getConnection().execute(
    `update "sign_in_device" set "last_seen_at" = greatest("last_seen_at", ?), "updated_at" = now()
      where "appuser_key" = ? and "device" = ?`,
    [now, appuserKey, device],
  );

/**
 * Takes the account's baseline if it has none: marks it, and records the devices of its recent
 * sessions. True for the one call that took it; once taken, it never is again.
 */
const takeBaseline = async (em: EntityManager, appuserKey: number, input: SignInDeviceInput): Promise<boolean> => {
  const claimed = await em.getConnection().execute<{ appuserKey: number }>(
    `update "appuser" set "sign_in_devices_baselined_at" = ?
      where "appuser_key" = ? and "sign_in_devices_baselined_at" is null
      returning "appuser_key" as "appuserKey"`,
    [input.now, appuserKey],
    'get',
  ) as undefined | { appuserKey: number };
  if (!claimed) return false;
  for (const userAgent of await input.recentSessionUserAgents()) {
    await insertDevice(em, appuserKey, deviceKey(describeUserAgent(userAgent)), input.now);
  }
  return true;
};

/** Records the device of a completed sign-in and says whether it is new to the account. */
export async function recordSignInDevice(em: EntityManager, input: SignInDeviceInput): Promise<SignInDeviceOutcome> {
  const account = await findSecurityRecipient(em, input.authUserId);
  if (!account || account.accountType === AppuserAccountType.DEMO) return 'no-account';
  const device = deviceKey(describeUserAgent(input.userAgent));

  // The baseline: when the account's recent sessions recorded nothing, this device is its first.
  const firstDevice = await takeBaseline(em, account.appuserKey, input) && await knownCount(em, account.appuserKey) === 0;
  if (device === UNKNOWN_DEVICE) return firstDevice ? 'baseline' : 'new';
  if (await insertDevice(em, account.appuserKey, device, input.now)) return firstDevice ? 'baseline' : 'new';
  await markSeen(em, account.appuserKey, device, input.now);
  return 'known';
}

/** A session refresh: its device is in use, so it stays known (recorded quietly if it was not). */
export async function markSignInDeviceSeen(em: EntityManager, input: SignInDeviceInput): Promise<void> {
  const account = await findSecurityRecipient(em, input.authUserId);
  if (!account || account.accountType === AppuserAccountType.DEMO) return;
  await takeBaseline(em, account.appuserKey, input);
  const device = deviceKey(describeUserAgent(input.userAgent));
  if (!await insertDevice(em, account.appuserKey, device, input.now)) await markSeen(em, account.appuserKey, device, input.now);
}

/**
 * A completed sign-in: records its device and, when the account had not been used on it, sends the
 * new sign-in email, once for this session. Not for the account's baseline or the demo account.
 */
export async function handleSignIn(
  em: EntityManager,
  input: SignInInput,
  provider?: SecurityEmailProvider,
): Promise<{ device: SignInDeviceOutcome; email?: SecurityEmailResult }> {
  const outcome = await recordSignInDevice(em, input);
  if (outcome !== 'new') return { device: outcome };
  const device = describeUserAgent(input.userAgent);
  const email = await sendSecurityEmailOnce(
    em,
    { authUserId: input.authUserId, ...(device ? { device } : {}), event: 'new_sign_in', eventKey: input.sessionId, occurredAt: input.now },
    provider,
  );
  return { device: outcome, email };
}
