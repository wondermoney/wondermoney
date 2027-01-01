import type { EntityManager } from '@mikro-orm/postgresql';
import { reportsOverview } from '@wondermoney/shared';
import { formatInTimeZone } from 'date-fns-tz';

import { DI } from '@app/database/di';
import { toDate } from '@app/database/sql';
import { parsePushSendPayload, PUSH_SEND_QUEUE, type WeeklyPayload } from '@app/jobs/push-send.queue';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { PushDevice } from '@entity/PushDevice';
import { TenantType } from '@entity/Tenant';
import { WeeklySpendingReview } from '@entity/WeeklySpendingReview';
import { LISBON_TIME_ZONE } from '@service/budget/aggregation-periods';
import { emailNotificationPreferenceService } from '@service/email/email-notification-preference.service';
import type { Enqueue } from '@service/queue/enqueue';
import { getRef } from '@utils/em-helpers';
import { ConflictError } from '@utils/errors';
import { userPreferencesSchema } from '@validators/preferences';

import { type Actor, membership } from './home-progress';
import { listWeeks } from './weekly-reviews';

type Command = { action: 'claim' | 'disable' | 'dismiss' } | { action: 'enable'; token: string };
interface Registration {
  appVersion: null | string;
  key: number;
  session: string;
}

export async function readReminder(actor: Actor, session: string, now: Date) {
  const member = await membership(DI.em, actor);
  const available = await canEnroll(DI.em, member);
  const active = available && member.weeklyDevice ? await registration(DI.em, actor, now, member.weeklyDevice.pushDeviceKey) : undefined;
  const email = await emailNotificationPreferenceService.evaluateStreamEligibility(actor.user.appuserKey, 'weeklyInsights');
  return {
    available,
    enabled: !!active,
    offer: available && !member.weeklyOfferAt && !active,
    thisPhone: active?.session === session,
    weeklyEmail: email.effectiveEnabled,
  };
}

export async function setReminder(actor: Actor, session: string, command: Command, now: Date) {
  const claimed = await DI.em.transactional(async (tx) => {
    const member = await membership(tx, actor, true);
    if (command.action === 'claim' && (member.weeklyOfferAt || member.weeklyDevice || !(await canEnroll(tx, member)))) return false;
    if (command.action === 'enable') {
      if (!(await canEnroll(tx, member))) throw new ConflictError('Finish a weekly review first');
      const device = await registration(tx, actor, now, undefined, command.token);
      if (device?.session !== session) throw new ConflictError('Register this phone first');
      member.weeklyDevice = getRef(tx, PushDevice, device.key);
    }
    if (command.action === 'disable') member.weeklyDevice = null;
    member.weeklyOfferAt ??= now;
    await tx.flush();
    return command.action === 'claim';
  });
  const state = await readReminder(actor, session, now);
  return { ...state, claimed: claimed && state.available && !state.enabled };
}

async function canEnroll(em: EntityManager, member: AppuserTenant) {
  return (
    !!member.homeProgress?.seen &&
    !!(await em.findOne(WeeklySpendingReview, { finishedAt: { $ne: null }, membership: member }))
  );
}

async function registration(em: EntityManager, actor: Actor, now: Date, device?: number, token?: string) {
  const [row] = await em.execute<Registration[]>(
    `
    select d.push_device_key as key, d.session_id as session, d.app_version as "appVersion"
    from push_device d join better_auth."session" s on d.session_id=s.id
    where d.appuser_key=? and d.disabled_at is null and d.deleted_at is null
      and s."userId"=? and s."expiresAt">? and ${token ? 'd.token=? for update of d' : 'd.push_device_key=?'}`,
    [actor.user.appuserKey, actor.user.externalUserId, now, token ?? device],
  );
  return row;
}

/** Tell the app to keep this installation registered even when the account-wide switches are off. */
export async function weeklyRegistration(em: EntityManager, appuserKey: number, session?: string) {
  if (!session) return false;
  const [row] = await em.execute(
    `select 1 from push_device d join appuser_tenant m on m.weekly_device_key=d.push_device_key
    where d.appuser_key=? and d.session_id=? and d.disabled_at is null and m.appuser_key=d.appuser_key and m.record_active and m.deleted_at is null limit 1`,
    [appuserKey, session],
  );
  return !!row;
}

/**
 * The first app that opens this week's review from a reminder while reviews are off on Home. Older ones only
 * find it through Home, so there the notification leads nowhere.
 */
const OPENS_REVIEW_WITH_HOME_OFF = [1, 0, 31];

async function candidate(em: EntityManager, membershipKey: number, now: Date) {
  const member = await em.findOne(
    AppuserTenant,
    { appuserTenantKey: membershipKey, deletedAt: null, recordActive: true, weeklyDevice: { $ne: null } },
    { populate: ['appuserKey', 'tenantKey'], refresh: true },
  );
  if (!member || member.role === HouseholdRole.VIEWER || !member.weeklyDevice) return;
  const tenant = member.tenantKey,
    user = member.appuserKey;
  if (
    !user.recordActive ||
    user.accountType === AppuserAccountType.DEMO ||
    !tenant.recordActive ||
    tenant.tenantType !== TenantType.REGULAR
  )
    return;
  const preferences = userPreferencesSchema.parse(user.preferences);
  if (!preferences.previewFeatures) return;
  const actor = { tenant, user };
  const pushDeviceKey = member.weeklyDevice.pushDeviceKey;
  const phone = await registration(em, actor, now, pushDeviceKey);
  if (!phone) return;
  if (member.homeProgress?.disabled && !opensReviewWithHomeOff(phone.appVersion)) return;
  const { current } = reportsOverview(await listWeeks(actor, now));
  // A reopened skip may be ready for voluntary review. It never prompts again.
  if (
    current?.status !== 'ready' ||
    (await em.findOne(WeeklySpendingReview, { membership: member, skippedAt: { $ne: null }, weekStart: current.from }))
  )
    return;
  const payload: WeeklyPayload = { appuserKey: user.appuserKey, membershipKey, pushDeviceKey, ref: current.ref, type: 'weekly' };
  return { from: current.from, payload, user };
}

function monday(now: Date) {
  return formatInTimeZone(now, LISBON_TIME_ZONE, 'i') === '1' && Number(formatInTimeZone(now, LISBON_TIME_ZONE, 'HH')) >= 9;
}

/** Registering a phone doesn't require its version, and one that sent none counts as old. */
function opensReviewWithHomeOff(appVersion: null | string): boolean {
  const parts = (appVersion ?? '').split('.').map(Number);
  for (const [index, needed] of OPENS_REVIEW_WITH_HOME_OFF.entries()) {
    const part = parts[index] ?? 0;
    if (part !== needed) return part > needed;
  }
  return true;
}

const batch = 50;
export async function sweepWeekly(em: EntityManager, enqueue: Enqueue, now: Date, after = 0) {
  if (!monday(now)) return 0;
  const rows = await em.execute<{ id: number }[]>(
    `select appuser_tenant_key as id from appuser_tenant where appuser_tenant_key>?
    and weekly_device_key is not null and record_active and deleted_at is null order by appuser_tenant_key limit ?`,
    [after, batch + 1],
  );
  let sent = 0;
  for (const row of rows.slice(0, batch)) {
    const eligible = await candidate(em, row.id, now);
    if (!eligible) continue;
    await enqueue.send(PUSH_SEND_QUEUE, parsePushSendPayload(eligible.payload));
    sent++;
  }
  if (rows.length > batch) await enqueue.send(PUSH_SEND_QUEUE, parsePushSendPayload({ after: rows[batch - 1]?.id, type: 'weekly-sweep' }));
  return sent;
}

/** All potentially retryable preparation precedes this claim. Once dispatched an uncertain acknowledgement must not cause another send. */
export async function claimWeekly(
  em: EntityManager,
  job: WeeklyPayload,
  now: Date,
): Promise<undefined | { device: { lastSeenAt: string; pushDeviceKey: number; token: string; }; user: Appuser; }> {
  if (!monday(now)) return;
  const target = await candidate(em, job.membershipKey, now);
  if (target?.payload.appuserKey !== job.appuserKey || target.payload.ref !== job.ref || target.payload.pushDeviceKey !== job.pushDeviceKey)
    return;
  const key = ['weekly', job.membershipKey, job.pushDeviceKey, target.from].join(':');
  const [device] = await em.execute<{ lastSeenAt: Date | string; token: string }[]>(
    `
    with eligible as (
      select d.token,d.last_seen_at from appuser_tenant m
      join push_device d on d.push_device_key=m.weekly_device_key and m.appuser_key=d.appuser_key
      join better_auth."session" s on s.id=d.session_id
      where m.appuser_tenant_key=? and m.appuser_key=? and d.push_device_key=? and d.disabled_at is null and d.deleted_at is null
        and m.record_active and m.deleted_at is null and m.role<>? and s."expiresAt">? and s."userId"=?
        and not exists(select 1 from weekly_spending_review where appuser_tenant_key=m.appuser_tenant_key and week_start=?)
    ), claimed as (
      insert into push_notification_claim (appuser_key,dedupe_key,created_at,updated_at)
      select ?,?,?,? from eligible on conflict (appuser_key,dedupe_key) do nothing returning 1
    )
    select token,last_seen_at as "lastSeenAt" from eligible,claimed`,
    [
      job.membershipKey,
      job.appuserKey,
      job.pushDeviceKey,
      HouseholdRole.VIEWER,
      now,
      target.user.externalUserId,
      target.from,
      job.appuserKey,
      key,
      now,
      now,
    ],
  );
  if (!device) return;
  return {
    device: { lastSeenAt: toDate(device.lastSeenAt).toISOString(), pushDeviceKey: job.pushDeviceKey, token: device.token },
    user: target.user,
  };
}
