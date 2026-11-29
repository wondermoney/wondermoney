import { emailGlobalOptOutService, type EmailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import type { EmailCategory } from '@service/email/email-preferences';
import { type AccountLanguage, accountLocale } from '@utils/account-language';
import { BACKEND_URL, FRONTEND_URL } from '@utils/constants';

/**
 * The unsubscribe of one kind of notification email: the link its footer shows and the matching
 * one-click `List-Unsubscribe` header (RFC 8058). Both carry the same token, for that category only,
 * so either turns off that kind of email and nothing else. Account emails (verification, password
 * reset, welcome, data export, API token expiry, household invite) have neither.
 *
 * - `url`, the footer link, opens the web app's confirmation page in the email's language
 *   (`/{locale}/unsubscribe?token=…`). Opening it changes nothing, since mail scanners follow
 *   links; the page names what the link turns off and redeems it when its button is pressed.
 * - `headers` point mail apps' own unsubscribe button straight at the API's one-click POST.
 */
export interface NotificationUnsubscribe {
  headers: Record<string, string>;
  url: string;
}

const trimSlash = (url: string) => url.replace(/\/$/u, '');

export function notificationUnsubscribe(
  appuserKey: number,
  category: EmailCategory,
  language: AccountLanguage,
  optOut: Pick<EmailGlobalOptOutService, 'generateCategoryToken'> = emailGlobalOptOutService,
): NotificationUnsubscribe {
  const token = encodeURIComponent(optOut.generateCategoryToken(appuserKey, category));
  const oneClickUrl = `${trimSlash(BACKEND_URL)}/v1/marketing/email-opt-out?token=${token}`;
  const pageUrl = `${trimSlash(FRONTEND_URL)}/${accountLocale(language)}/unsubscribe?token=${token}`;
  return { headers: oneClickUnsubscribeHeaders(oneClickUrl), url: pageUrl };
}

/** The one-click `List-Unsubscribe` headers (RFC 8058) for a notification's unsubscribe link. */
export function oneClickUnsubscribeHeaders(url: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}
