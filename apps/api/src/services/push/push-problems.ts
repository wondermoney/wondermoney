import * as Sentry from '@sentry/node';

import logger from '@utils/logger';

/**
 * What Expo's answers mean for us. Expo reports an error per message, on its ticket when it sends
 * and later on its receipt (https://docs.expo.dev/push-notifications/sending-notifications/#individual-errors):
 *
 * - `DeviceNotRegistered`: the token no longer reaches a phone (the app was removed, or the token
 *   rotated). That device is disabled until the app registers it again.
 * - `MessageRateExceeded`: too many messages to one phone; it clears by itself.
 * - anything else (`InvalidCredentials`, `MismatchSenderId`, `MessageTooBig`, a code we don't
 *   know) is a problem with this server's setup or our messages, not with the phone: missing or
 *   wrong APNs or FCM credentials on the Expo project, or a token from an app built with another
 *   Expo project. The device is kept, and the problem is reported.
 *
 * A setup problem fails every send until someone fixes it, so it is reported once
 * ({@link PUSH_PROBLEM_REPORT_INTERVAL_MS} per code per process), not once per send.
 */
const DEVICE_NOT_REGISTERED = 'DeviceNotRegistered';
const TRANSIENT_ERRORS = new Set(['MessageRateExceeded']);

export type ExpoPushErrorKind = 'device_gone' | 'setup' | 'transient';

export interface PushProblem {
  /** Expo's error code (`InvalidCredentials`), or `http_<status>` for a refused request. */
  code: string;
  /** Expo's own text for it, which names the project or platform but no person. */
  message?: string;
  /** Where it was seen. */
  stage: 'receipt' | 'request' | 'ticket';
}

export type ReportPushProblem = (problem: PushProblem) => void;

export function classifyExpoPushError(code: string | undefined): ExpoPushErrorKind {
  if (code === DEVICE_NOT_REGISTERED) return 'device_gone';
  if (code && TRANSIENT_ERRORS.has(code)) return 'transient';
  return 'setup';
}

/** At most one report per error code in this long, per process. */
export const PUSH_PROBLEM_REPORT_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function createPushProblemReporter(deps: { capture?: (problem: PushProblem) => void; now?: () => number } = {}): ReportPushProblem {
  const capture = deps.capture ?? captureInSentry;
  const now = deps.now ?? Date.now;
  const lastReported = new Map<string, number>();
  return (problem) => {
    const at = now();
    const last = lastReported.get(problem.code);
    if (last !== undefined && at - last < PUSH_PROBLEM_REPORT_INTERVAL_MS) return;
    lastReported.set(problem.code, at);
    capture(problem.message === undefined ? problem : { ...problem, message: withoutPushTokens(problem.message) });
  };
}

const PUSH_TOKEN = /Expo(?:nent)?PushToken\[[^\]]*\]?/gu;

/** Expo's messages can quote the token they are about; a token reaches someone's phone, so it never leaves in a report. */
function captureInSentry(problem: PushProblem): void {
  const message = `Expo push service: ${problem.code}`;
  logger.error({ code: problem.code, expoMessage: problem.message, queue: 'push-send', stage: problem.stage }, message);
  // One Sentry issue per code, however many sends and processes hit it.
  Sentry.captureMessage(message, {
    extra: { expoMessage: problem.message, stage: problem.stage },
    fingerprint: ['push-send', problem.code],
    level: 'error',
    tags: { expoError: problem.code, queue: 'push-send' },
  });
}

function withoutPushTokens(message: string): string {
  return message.replace(PUSH_TOKEN, '[push token]');
}

/** The worker's reporter: one per process. */
export const reportPushProblem: ReportPushProblem = createPushProblemReporter();
