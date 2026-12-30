import type { EntityManager } from '@mikro-orm/postgresql';
import { type LifecycleTipEmailProps, type RenderedEmail, renderLifecycleTipEmail, renderQuietCheckInEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { supportInbox } from '@service/email/email-transport';
import type { NotificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

export interface LifecycleAddress {
  appuserKey: number;
  emailAddress: string;
  emailVerified: boolean;
  firstName?: string;
  language: AccountLanguage;
}

export interface LifecycleProps {
  brandName: string;
  firstName?: string;
  language: LifecycleTipEmailProps['language'];
  replyEnabled: boolean;
  settingsUrl: string;
  unsubscribeUrl: string;
}

export type UnsubscribeFor = (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe;

type LifecycleEmail = (
  | { campaign: 'quiet_check_in' }
  | {
    campaign: LifecycleTipEmailProps['campaign'];
    /** Whether the server can import files: the general tip for getting started then names the import. */
    importAvailable?: boolean;
    renderDetailed: (home: string, shared: LifecycleProps) => Promise<RenderedEmail>;
  }
) & {
  idempotencyKey: string;
  unsubscribeFor: UnsubscribeFor;
};

/**
 * A batch can take minutes. After the claim, check the login against the address we are
 * about to send to, even on servers where AI needs no verification. This only selects copy.
 */
export async function verifiedLifecycleAddress(
  em: EntityManager,
  { appuserKey, emailAddress }: Pick<LifecycleAddress, 'appuserKey' | 'emailAddress'>,
): Promise<boolean> {
  const [login] = await em.getConnection().execute<{ verified: boolean }[]>(
    `select "u"."emailVerified" as "verified"
       from "appuser" "a" join "better_auth"."user" "u" on "u"."id" = "a"."external_user_id"
      where "a"."appuser_key" = ? and "a"."email_address" = ? and "u"."email" = "a"."email_address"`,
    [appuserKey, emailAddress],
  );
  return login?.verified === true;
}

/** Keep personal links and the To name together. The Home check-in is generic for everyone. */
export async function sendLifecycleEmail(
  input: LifecycleAddress,
  email: LifecycleEmail,
): Promise<RenderedEmailOutcome> {
  const { idempotencyKey, unsubscribeFor } = email;
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const reminder = email.campaign === 'import_reminder';
  const unsubscribe = unsubscribeFor(input.appuserKey, reminder ? EmailCategory.IMPORT_REMINDERS : EmailCategory.GROWTH, input.language);
  const inbox = reminder || email.campaign === 'quiet_check_in' ? undefined : supportInbox();
  const shared = {
    brandName: instanceName(),
    language: copyLocale(input.language),
    replyEnabled: Boolean(inbox),
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  };
  let name: string | undefined;
  let rendered: RenderedEmail;
  if (!('renderDetailed' in email)) {
    rendered = await renderQuietCheckInEmail({ ...shared, ctaUrl: home });
  } else if (input.emailVerified) {
    name = input.firstName;
    rendered = await email.renderDetailed(home, { ...shared, ...(name ? { firstName: name } : {}) });
  } else {
    rendered = await renderLifecycleTipEmail({
      ...shared,
      campaign: email.campaign,
      ctaUrl: reminder ? `${home}/accounts` : email.campaign === 'while_away' ? `${home}/accounts/transactions` : home,
      importAvailable: email.importAvailable,
    });
  }
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    idempotencyKey,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(name ? { name } : {}) },
  });
}
