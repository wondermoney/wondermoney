import type { EntityManager } from '@mikro-orm/postgresql';

import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { type Tenant, TenantType } from '@entity/Tenant';
import { visibleAccountSql } from '@service/account/account-access';
import { isAnalyticsOutboxEnabled } from '@service/analytics/analytics-outbox.service';

/**
 * Home only needs the decision. Use the existing, short-lived activity history without
 * extending retention. recordUserActive has already counted this request and guarantees
 * one row per client per UTC day. Bound the lookup by the unique event_id index.
 */
export async function mobileCompanionEligible(em: EntityManager, user: Appuser, tenant: Tenant): Promise<boolean> {
  if (user.accountType === AppuserAccountType.DEMO || tenant.tenantType === TenantType.DEMO
    || user.analyticsObjectedAt || !isAnalyticsOutboxEnabled()) return false;

  const { appuserKey, externalUserId } = user;
  // Only v2 identifies the platform in the daily key. Older events cannot prove web use.
  const prefix = `user_active.v2:${externalUserId}:`;
  const [result] = await em.getConnection().execute<{ eligible: boolean }[]>(
    `select
       count(*) filter (where properties ->> 'platform' = 'web') >= 2
       and count(*) filter (where properties ->> 'platform' = 'mobile') = 0
       and not exists (select 1 from push_device where appuser_key = ?)
       and not exists (select 1 from mobile_pairing where appuser_key = ? and session_id is not null and deleted_at is null)
       and (
         exists (
           select 1 from account a
             join "transaction" t on t.account_key = a.account_key and t.tenant_key = a.tenant_key
             join transaction_status s on s.transaction_status_key = t.transaction_status_key
            where a.tenant_key = ? and a.account_owner_appuser_key = ? and ${visibleAccountSql('a', appuserKey)}
              and a.deleted_at is null and t.deleted_at is null and s.name = 'BOOKED'
         ) or exists (
           select 1 from portfolio p
             join financial_transaction f on f.portfolio_key = p.portfolio_key and f.tenant_key = p.tenant_key
            where p.tenant_key = ? and p.portfolio_owner_appuser_key = ?
              and p.deleted_at is null and f.deleted_at is null
         )
       ) as eligible
     from analytics_outbox
     where event_name = 'user_active' and distinct_id = ? and deleted_at is null
       and event_id between ? and ?`,
    [appuserKey, appuserKey, tenant.tenantKey, appuserKey, tenant.tenantKey, appuserKey,
      externalUserId, `${prefix}0000-01-01`, `${prefix}9999-12-31:web`],
  );
  return result?.eligible === true;
}
