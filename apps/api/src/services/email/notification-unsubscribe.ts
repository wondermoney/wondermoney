import { emailGlobalOptOutService, type EmailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import type { EmailCategory } from '@service/email/email-preferences';
import { BACKEND_URL } from '@utils/constants';

/**
 * The unsubscribe of one kind of notification email: the link its footer shows and the matching
 * one-click `List-Unsubscribe` header (RFC 8058). Both carry a token for that category only, so
 * following either turns off that kind of email and nothing else. Account emails (verification,
 * password reset, welcome, data export, API token expiry, household invite) have neither.
 */
export interface NotificationUnsubscribe {
  headers: Record<string, string>;
  url: string;
}

export function notificationUnsubscribe(
  appuserKey: number,
  category: EmailCategory,
  optOut: Pick<EmailGlobalOptOutService, 'generateCategoryToken'> = emailGlobalOptOutService,
): NotificationUnsubscribe {
  const token = optOut.generateCategoryToken(appuserKey, category);
  const url = `${BACKEND_URL.replace(/\/$/u, '')}/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`;
  return { headers: oneClickUnsubscribeHeaders(url), url };
}

/** The one-click `List-Unsubscribe` headers (RFC 8058) for a notification's unsubscribe link. */
export function oneClickUnsubscribeHeaders(url: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}
