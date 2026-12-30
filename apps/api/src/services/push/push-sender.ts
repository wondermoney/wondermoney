import type { EntityManager } from '@mikro-orm/postgresql';
import type { AnalyticsPushCategory } from '@wondermoney/shared';

import { DI } from '@app/database/di';
import { enqueuePushReceiptCheck, PUSH_RECEIPT_DELAY_MS, type PushSendPayload, type WeeklyPayload } from '@app/jobs/push-send.queue';
import { AppuserAccountType, type SupportedLanguages } from '@entity/Appuser';
import { recordServiceEvent } from '@service/analytics/service-events.service';
import type { Enqueue } from '@service/queue/enqueue';
import logger from '@utils/logger';

import { ExpoPushClient, type ExpoPushMessage, type ExpoPushReceipt, type ExpoPushTicket } from './expo-push-client';
import { type LivePushDevice, PushDeviceService } from './push-device.service';
import { pushCategoryOf, pushLanguageFor, type PushNotification, type RenderedPush, renderPush, renderWeekly } from './push-messages';
import { PushPreferenceService } from './push-preference.service';
import { classifyExpoPushError, type PushProblem, type ReportPushProblem, reportPushProblem } from './push-problems';

export interface PushSenderDeps {
  client?: Pick<ExpoPushClient, 'getReceipts' | 'send'>;
  em?: EntityManager;
  enqueue: Enqueue;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** Where a setup problem Expo reports (missing APNs or FCM credentials) goes; once per code. */
  reportProblem?: ReportPushProblem;
}

export type PushSendOutcome =
  | { failed: number; sent: number; status: 'sent'; unregistered: number }
  | { reason: 'no_devices' | 'preference_off' | 'user_unavailable'; status: 'skipped' };

type ExpoMessageError = Extract<ExpoPushReceipt | ExpoPushTicket, { status: 'error' }>;

/**
 * What one error on a ticket or a receipt means: whether to disable that device, after reporting
 * a setup problem (`push-problems.ts`). Only `DeviceNotRegistered` disables a device.
 */
function handleMessageError(error: ExpoMessageError, stage: PushProblem['stage'], report: ReportPushProblem): 'disable' | 'keep' {
  const raw = error.details?.error;
  const kind = classifyExpoPushError(raw);
  if (kind === 'device_gone') return 'disable';
  if (kind === 'setup') {
    const code = typeof raw === 'string' && /^[\w.-]{1,64}$/u.test(raw) ? raw : 'unknown';
    report({ code, ...(typeof error.message === 'string' ? { message: error.message.slice(0, 500) } : {}), stage });
  }
  return 'keep';
}

/**
 * Sends one notification to every live device of one person. Everything is checked again here,
 * whatever the producer checked when it queued it: the person's account, the category's switch and
 * their devices. A ticket Expo answers with `DeviceNotRegistered` disables that token at once; the
 * other tickets are checked again through their receipts later. Any other error keeps the device
 * and, when it is a setup problem rather than a passing one, is reported (once per code).
 */
export async function sendPushNotification(
  input: { appuserKey: number; notification: PushNotification },
  deps: PushSenderDeps,
): Promise<PushSendOutcome> {
  const em = deps.em ?? DI.em;
  const now = deps.now ?? (() => new Date());

  const appuserRow = await em.getConnection().execute<{
    accountType: AppuserAccountType;
    analyticsObjectedAt: Date | null;
    externalUserId: string;
    language: SupportedLanguages;
  }>('select "account_type" as "accountType", "analytics_objected_at" as "analyticsObjectedAt", "external_user_id" as "externalUserId", "language" from "appuser" where "appuser_key" = ? and "record_active" = true and "deleted_at" is null', [input.appuserKey], 'get');
  // `execute(..., 'get')` resolves to undefined when there is no row, but is typed as the row.
  const appuser = appuserRow as typeof appuserRow | undefined;
  if (!appuser) return { reason: 'user_unavailable', status: 'skipped' };

  const category = pushCategoryOf(input.notification);
  if (category && !(await new PushPreferenceService(em).isEnabled(input.appuserKey, category)))
    return { reason: 'preference_off', status: 'skipped' };

  const devices = new PushDeviceService(em);
  const live = await devices.liveDevices(input.appuserKey, now());
  if (live.length === 0) return { reason: 'no_devices', status: 'skipped' };

  const rendered = renderPush(input.notification, pushLanguageFor(appuser.language));
  return dispatch(deps, input.appuserKey, appuser, category, rendered, live);
}

export async function sendWeeklyReminder(input: WeeklyPayload, deps: PushSenderDeps) {
  const { claimWeekly } = await import('@service/home-progress/weekly-reminder');
  const target = await claimWeekly(deps.em ?? DI.em, input, deps.now?.() ?? new Date());
  if (!target) return { status: 'skipped' as const };
  return dispatch(deps, input.appuserKey, target.user, 'weeklyReview', renderWeekly(input.ref, pushLanguageFor(target.user.language)), [
    target.device,
  ]);
}

async function dispatch(
  deps: PushSenderDeps,
  appuserKey: number,
  appuser: { accountType: AppuserAccountType; analyticsObjectedAt?: Date | null; externalUserId: string; language: SupportedLanguages },
  category: AnalyticsPushCategory | null,
  rendered: RenderedPush,
  live: LivePushDevice[],
): Promise<PushSendOutcome> {
  const report = deps.reportProblem ?? reportPushProblem;
  const em = deps.em ?? DI.em;
  const devices = new PushDeviceService(em);
  const now = deps.now ?? (() => new Date());
  const messages: ExpoPushMessage[] = live.map((device) => ({
    body: rendered.body,
    channelId: 'default',
    data: rendered.data,
    priority: 'high',
    sound: 'default',
    title: rendered.title,
    to: device.token,
  }));
  const tickets = await (deps.client ?? new ExpoPushClient()).send(messages);

  const rejected: LivePushDevice[] = [];
  const receipts: Extract<PushSendPayload, { type: 'receipts' }>['tickets'] = [];
  let failed = 0;
  tickets.forEach((ticket, index) => {
    const device = live[index];
    if (!device) return;
    if (ticket.status === 'ok') receipts.push({ id: ticket.id, lastSeenAt: device.lastSeenAt, pushDeviceKey: device.pushDeviceKey });
    else if (handleMessageError(ticket, 'ticket', report) === 'disable') rejected.push(device);
    else failed += 1;
  });
  const unregistered = await devices.disable(rejected, now());
  if (receipts.length > 0) {
    if (category && appuser.accountType !== AppuserAccountType.DEMO) {
      await recordServiceEvent(em, appuser, 'comms_push_sent', { category, locale: appuser.language }, { env: deps.env });
    }
    try {
      await enqueuePushReceiptCheck(receipts, new Date(now().getTime() + PUSH_RECEIPT_DELAY_MS), { enqueue: deps.enqueue });
    } catch (error) {
      // The notification went out; a missed receipt check only delays disabling a dead token to the next send.
      logger.warn({ appuserKey, error }, 'Could not queue the push receipt check');
    }
  }
  return { failed, sent: receipts.length, status: 'sent', unregistered };
}

/**
 * Reads the receipts of earlier sends: disables the tokens Expo reports as unregistered, and reports
 * a setup problem (Apple or Google refusing the project's credentials shows up here) once per code.
 */
export async function checkPushReceipts(
  tickets: Extract<PushSendPayload, { type: 'receipts' }>['tickets'],
  deps: Omit<PushSenderDeps, 'enqueue'>,
): Promise<{ checked: number; failed: number; unregistered: number }> {
  const em = deps.em ?? DI.em;
  const now = deps.now ?? (() => new Date());
  const report = deps.reportProblem ?? reportPushProblem;
  const receipts = await (deps.client ?? new ExpoPushClient()).getReceipts(tickets.map((ticket) => ticket.id));
  const rejected: typeof tickets = [];
  let failed = 0;
  for (const ticket of tickets) {
    const receipt = receipts[ticket.id];
    if (receipt?.status !== 'error') continue;
    if (handleMessageError(receipt, 'receipt', report) === 'disable') rejected.push(ticket);
    else failed += 1;
  }
  const unregistered = await new PushDeviceService(em).disable(rejected, now());
  return { checked: Object.keys(receipts).length, failed, unregistered };
}
