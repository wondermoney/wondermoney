import type { EntityManager } from '@mikro-orm/postgresql';
import { renderImportRecoveryEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { visibleAccountToPersonSql } from '@service/account/account-visibility-sql';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { type EmailClaim, sendClaimedEmails } from '@service/email/claimed-email-run';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { noArrivalInProgress } from '@service/email/setup-activity';
import { importAttempts, importMembership, mayImport, RECOVERY_WINDOW_MS } from '@service/transaction-import/import-recovery';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

const EMAIL_TYPE = 'import-recovery:v1';
const HOUR = 60 * 60 * 1000;

export interface ImportRecoveryRecipient {
  analyticsObjectedAt: Date | null;
  appuserKey: number;
  emailAddress: string;
  externalUserId: string;
  language: AccountLanguage;
  tenantKey: number;
}

interface Options {
  em: EntityManager;
  env?: NodeJS.ProcessEnv;
  now: Date;
  send?: (recipient: ImportRecoveryRecipient) => Promise<RenderedEmailOutcome>;
  spacingMs?: number;
}

/**
 * Wait for a quiet hour across both importers. A successful commit (even a duplicate-only
 * one), an empty bank sync or any data of the person's own ends the need for help. Another
 * member's private data cannot affect the decision. Reuse this predicate at claim time.
 */
export async function sendImportRecoveries({ em, env, now, send = sendImportRecoveryEmail, spacingMs }: Options) {
  const check = due(now);
  const recipients = await em.getConnection().execute<ImportRecoveryRecipient[]>(
    `select a.appuser_key as "appuserKey", m.tenant_key as "tenantKey", a.email_address as "emailAddress", a.language,
            a.analytics_objected_at as "analyticsObjectedAt", a.external_user_id as "externalUserId"
       ${check.sql} order by i.updated_at, a.appuser_key limit 100`, check.params,
  );
  return sendClaimedEmails({
    claim: (person, tx) => claim(tx, person, now),
    em,
    label: 'Import recovery',
    onAccepted: (person) => recordCommsEmailSent(em, person, {
      campaign: 'import_recovery', category: EmailCategory.ACCOUNT_RECOVERY, locale: person.language,
    }, { env }),
    recipients,
    send,
    spacingMs,
  });
}

export async function sendImportRecoveryEmail(person: ImportRecoveryRecipient, unsubscribeFor = notificationUnsubscribe): Promise<RenderedEmailOutcome> {
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(person.language)}`;
  const unsubscribe = unsubscribeFor(person.appuserKey, EmailCategory.ACCOUNT_RECOVERY, person.language);
  const rendered = await renderImportRecoveryEmail({
    brandName: instanceName(),
    language: copyLocale(person.language),
    recoveryUrl: home,
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  });
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    idempotencyKey: `${EMAIL_TYPE}:${person.appuserKey}`,
    subject: rendered.subject,
    text: rendered.text,
    to: { email: person.emailAddress },
  });
}

function due(now: Date) {
  const idle = noArrivalInProgress(now, 'membership');
  return {
    params: [new Date(now.getTime() - RECOVERY_WINDOW_MS), new Date(now.getTime() - HOUR), now, ...idle.params],
    sql: `${importMembership}
       cross join lateral (
         select * from (
           ${importAttempts}
           union all
           select 'preview', null, null, 'preview', m.statement_preview_at, null, true where m.statement_preview_at is not null
         ) attempts order by updated_at desc, id desc nulls last limit 1
       ) i
      where ${mayImport} and not a.import_recovery_claimed and a.marketing_opt_out is null
        and i.updated_at > ? and i.updated_at <= ? and i.usable and (i.expires_at is null or i.expires_at > ?)
        and i.status in ('preview','failed','waiting_for_upload','uploaded','ready','needs_mapping','needs_column_mapping','needs_asset_review','ready_to_import')
        and not exists (select 1 from email_notification_preference p where p.appuser_key = a.appuser_key and p.deleted_at is null and not p.account_recovery_enabled)
        and not exists (select 1 from transaction_import_session s where s.tenant_key = m.tenant_key and s.appuser_key = a.appuser_key
                          and s.status in ('succeeded','partial','importing'))
        and not exists (select 1 from portfolio_import_session s where s.tenant_key = m.tenant_key and s.appuser_key = a.appuser_key
                          and (s.status in ('succeeded','importing') or (s.status = 'partial' and s.summary_json->>'terminalKind' is not null)))
        and not exists (
          select 1 from account acc where acc.tenant_key = m.tenant_key and ${visibleAccountToPersonSql('acc', 'a')}
            and ((acc.account_owner_appuser_key = a.appuser_key and acc.transactions_refreshed_at is not null) or exists (
              select 1 from "transaction" t where t.tenant_key = m.tenant_key and t.account_key = acc.account_key
                and (acc.account_owner_appuser_key = a.appuser_key or t.appuser_key = a.appuser_key))))
        and not exists (
          select 1 from portfolio p join financial_transaction f on f.portfolio_key = p.portfolio_key and f.tenant_key = m.tenant_key
           where p.tenant_key = m.tenant_key and (p.portfolio_owner_appuser_key = a.appuser_key or f.appuser_key = a.appuser_key))
        and ${idle.sql}`,
  };
}

/**
 * Hold the shared recipient lock through both writes. ACCOUNT_RECOVERY is urgent, so it can go
 * even at the weekly limit. Its sent_email row counts toward the limit for later non-urgent mail.
 */
async function claim(tx: EntityManager, person: ImportRecoveryRecipient, now: Date): Promise<EmailClaim | null> {
  const connection = tx.getConnection();
  const check = due(now);
  const [taken] = await connection.execute<{ key: number }[]>(
    `with claimed as (
       update appuser set import_recovery_claimed = true where appuser_key = ? and not import_recovery_claimed
         and exists (select 1 ${check.sql} and a.appuser_key = ? and m.tenant_key = ? and a.email_address = ?)
       returning appuser_key)
     insert into sent_email (appuser_appuser_key,email_type,sent_at,status,attempt_count,created_at,updated_at)
       select appuser_key, ?, now(), 'sending', 1, now(), now() from claimed
       on conflict (appuser_appuser_key,email_type) do nothing returning sent_email_key as key`,
    [person.appuserKey, ...check.params, person.appuserKey, person.tenantKey, person.emailAddress, EMAIL_TYPE],
    'all',
    tx.getTransactionContext(),
  );
  if (!taken) return null;
  return {
    release: () => connection.execute(
      `with returned as (delete from sent_email where sent_email_key = ? and status = 'sending' returning appuser_appuser_key)
       update appuser set import_recovery_claimed = false from returned where appuser_key = returned.appuser_appuser_key`, [taken.key],
    ),
    sentEmailKey: taken.key,
  };
}
