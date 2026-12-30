import type { EntityManager } from '@mikro-orm/postgresql';
import { renderGoalFirstPlanEmail } from '@wondermoney/react-email';
import { planPaths, type PlanStep, planSteps } from '@wondermoney/shared';

import { AppuserAccountType } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { TenantType } from '@entity/Tenant';
import { visibleAccountToPersonSql } from '@service/account/account-visibility-sql';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { type ClaimedEmailRun, claimSentEmail, sendClaimedEmails } from '@service/email/claimed-email-run';
import type { RenderedEmailOutcome } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { type LifecycleAddress, sendLifecycleEmail, type UnsubscribeFor, verifiedLifecycleAddress } from '@service/email/lifecycle-email';
import { notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { noOptionalEmailSince, withinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { noArrivalInProgress } from '@service/email/setup-activity';

const DAY = 86_400_000;
const EMAIL_TYPE = 'goal-first-plan:v1';

interface Input extends LifecycleAddress {
  step: PlanStep;
}

interface Recipient extends Omit<LifecycleAddress, 'emailVerified' | 'firstName'> {
  analyticsObjectedAt: Date | null;
  externalUserId: string;
  goals: unknown;
  hasCard: boolean;
}

export async function sendGoalFirstPlan(
  input: Input,
  unsubscribeFor: UnsubscribeFor = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  return sendLifecycleEmail(input, {
    campaign: 'goal_first_plan',
    idempotencyKey: `${EMAIL_TYPE}:${input.appuserKey}`,
    renderDetailed: (home, shared) => renderGoalFirstPlanEmail({
      ...shared,
      ctaUrl: home + planPaths[input.step],
      step: input.step,
    }),
    unsubscribeFor,
  });
}

export async function sendGoalFirstPlans(deps: {
  em: EntityManager;
  env?: NodeJS.ProcessEnv;
  now: Date;
  send?: typeof sendGoalFirstPlan;
  spacingMs?: number;
}): Promise<ClaimedEmailRun> {
  const { em, now, send = sendGoalFirstPlan } = deps;
  const due = eligible(now);
  const recipients = await em.getConnection().execute<Recipient[]>(
    `select a.appuser_key as "appuserKey", a.email_address as "emailAddress", a.external_user_id as "externalUserId",
            a.language, a.analytics_objected_at as "analyticsObjectedAt", case when a.preferences @> '{"previewFeatures":true,"onboardingGoals":["spending"]}'::jsonb
              then (a.preferences->'onboardingGoals') - 'spending'
              else a.preferences->'onboardingGoals' end as goals,
            exists (
              select 1 from appuser_tenant m join account c on c.tenant_key = m.tenant_key
                join credit_card_detail d on d.account_key = c.account_key and d.tenant_key = c.tenant_key
               where m.appuser_key = a.appuser_key and m.record_active and m.deleted_at is null
                 and not c.closed and c.deleted_at is null and d.deleted_at is null and ${visibleAccountToPersonSql('c', 'a')}) as "hasCard"
       from appuser a where ${due.sql} order by a.appuser_key limit 300`,
    due.params,
  );
  return sendClaimedEmails({
    // Under the recipient lock, recheck consent, plans and spacing before reserving a slot.
    claim: async ({ appuserKey, emailAddress }, tx) => {
      const claim = await claimSentEmail(tx, appuserKey, EMAIL_TYPE, {
        params: [...due.params, emailAddress], sql: `${due.sql} and a.email_address = ?`,
      });
      if (!claim) return null;
      await tx.getConnection().execute('update appuser set goal_first_plan_claimed = true where appuser_key = ?', [appuserKey], 'run', tx.getTransactionContext());
      return {
        release: () => em.getConnection().execute(
          `with returned as (delete from sent_email where sent_email_key = ? returning appuser_appuser_key)
           update appuser set goal_first_plan_claimed = false from returned where appuser.appuser_key = returned.appuser_appuser_key`,
          [claim.sentEmailKey],
        ),
        sentEmailKey: claim.sentEmailKey,
      };
    },
    em,
    label: 'First plan email',
    onAccepted: async (recipient) => {
      await recordCommsEmailSent(
        em,
        { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: recipient.analyticsObjectedAt, externalUserId: recipient.externalUserId },
        { campaign: 'goal_first_plan', category: EmailCategory.GROWTH, locale: recipient.language },
        { env: deps.env },
      );
    },
    recipients,
    send: async (recipient) => {
      const { appuserKey, emailAddress, goals, hasCard, language } = recipient;
      const step = planSteps(goals).find((choice) => choice !== 'card' || !hasCard) ?? 'budget';
      return send({ appuserKey, emailAddress, emailVerified: await verifiedLifecycleAddress(em, recipient), language, step });
    },
    spacingMs: deps.spacingMs,
  });
}

/**
 * The worker is outside tenant context. Only an owned booked row in a current writable household
 * can start this invitation. Older data, even deleted or in a former household, rules out a new
 * first arrival. A portfolio already supplies a plan, so a trade can only disqualify someone.
 * Last use is a UTC date. Exclude unknown dates and all of yesterday to guarantee 24 hours.
 */
function eligible(now: Date) {
  const oldest = new Date(now.getTime() - 5 * DAY);
  const youngest = new Date(now.getTime() - 3 * DAY);
  const yesterday = new Date(now.getTime() - DAY);
  const gap = noOptionalEmailSince(youngest);
  const cap = withinOptionalEmailWeeklyCap(now);
  const idle = noArrivalInProgress(now);
  return {
    params: [
      AppuserAccountType.DEMO, yesterday.toISOString().slice(0, 10), yesterday,
      HouseholdRole.VIEWER, TenantType.REGULAR, oldest, youngest, oldest, oldest,
      ...idle.params, ...gap.params, ...cap.params,
    ],
    sql: `a.goal_first_plan_claimed = false and a.deleted_at is null and a.record_active and a.account_type <> ?
      and not (coalesce(a.preferences @> '{"previewFeatures":true,"onboardingGoals":["spending"]}'::jsonb, false)
        and not a.preferences @> '{"onboardingGoals":["budget"]}'::jsonb
        and not a.preferences @> '{"onboardingGoals":["credit_card"]}'::jsonb
        and not a.preferences @> '{"onboardingGoals":["financial_freedom"]}'::jsonb
        and not a.preferences @> '{"onboardingGoals":["investments_net_worth"]}'::jsonb)
      and a.marketing_opt_out is null and a.last_activation_email_at is null
      and a.last_used_on < ?
      and not exists (select 1 from better_auth.session s where s."userId" = a.external_user_id and s."updatedAt" > ?)
      and not exists (
        select 1 from email_notification_preference p
         where p.appuser_key = a.appuser_key and p.deleted_at is null and not p.growth_emails_enabled)
      and exists (
        select 1 from appuser_tenant m join tenant h on h.tenant_key = m.tenant_key
         where m.appuser_key = a.appuser_key and m.record_active and m.deleted_at is null and m.role <> ?
           and h.tenant_type = ? and h.record_active and h.deleted_at is null
           and exists (
             select 1 from account acc
               join "transaction" t on t.account_key = acc.account_key and t.tenant_key = acc.tenant_key
               join transaction_status st on st.transaction_status_key = t.transaction_status_key and st.name = 'BOOKED'
              where acc.tenant_key = m.tenant_key and acc.account_owner_appuser_key = a.appuser_key
                and acc.deleted_at is null and t.deleted_at is null and not t.hidden
                and t.created_at between ? and ?))
      and not exists (
        select 1 from account acc
          join "transaction" t on t.account_key = acc.account_key and t.tenant_key = acc.tenant_key
          join transaction_status st on st.transaction_status_key = t.transaction_status_key and st.name = 'BOOKED'
         where acc.account_owner_appuser_key = a.appuser_key and t.created_at < ?)
      and not exists (
        select 1 from portfolio pf join financial_transaction f on f.portfolio_key = pf.portfolio_key and f.tenant_key = pf.tenant_key
         where pf.portfolio_owner_appuser_key = a.appuser_key and f.created_at < ?)
      and not exists (
        select 1 from appuser_tenant m
         where m.appuser_key = a.appuser_key and m.record_active and m.deleted_at is null and (
           exists (select 1 from budget b where b.tenant_key = m.tenant_key and b.deleted_at is null
                    and (b.owner_appuser_key is null or b.owner_appuser_key = a.appuser_key))
           or exists (select 1 from goal g where g.tenant_key = m.tenant_key and g.deleted_at is null)
           or exists (select 1 from portfolio pf where pf.tenant_key = m.tenant_key and pf.deleted_at is null)))
      and ${idle.sql} and ${gap.sql} and ${cap.sql}`,
  };
}
