import type { EntityManager } from '@mikro-orm/postgresql';

import type { TenantContext } from '@app/database/filters/tenant-filter';
import { AppuserTenant } from '@entity/AppuserTenant';
import { writableAccountToPersonSql } from '@service/account/account-visibility-sql';

export const RECOVERY_WINDOW_MS = 48 * 60 * 60 * 1000;

/** The CSV preview precedes staging. Keep only the time, never the object key or the error. */
export async function noteStatementPreview(em: EntityManager, { appuserKey, tenantKey }: TenantContext, at: Date): Promise<void> {
  await em.nativeUpdate(AppuserTenant, { appuserKey: { appuserKey }, deletedAt: null, recordActive: true, tenantKey: { tenantKey } }, { statementPreviewAt: at });
}

/** Both readers start with the actual membership m, even in a worker without tenant filters. */
export const importMembership = `
  from appuser_tenant m
  join appuser a on a.appuser_key = m.appuser_key and a.deleted_at is null and a.record_active and a.account_type <> 'demo'
  join tenant h on h.tenant_key = m.tenant_key and h.deleted_at is null and h.record_active and h.tenant_type = 'regular'`;

export const mayImport = `m.record_active and m.deleted_at is null and m.role <> 'viewer'`;

/** Keep terminal states in the email's ordering so a newer cancellation cannot revive an earlier failure. */
export const importAttempts = `
  select 'transactions' as kind, s.public_id as id, s.format, s.status::text as status, s.updated_at, s.expires_at,
         (s.deleted_at is null and (s.committed_at is null or s.status = 'failed') and s.details_deleted_at is null
          and (s.account_key is null or exists (
            select 1 from account acc where acc.account_key = s.account_key and acc.tenant_key = m.tenant_key
              and not acc.closed and acc.deleted_at is null and ${writableAccountToPersonSql('acc', 'm')}))) as usable
    from transaction_import_session s where s.appuser_key = m.appuser_key and s.tenant_key = m.tenant_key
  union all
  select 'portfolio', s.portfolio_import_session_key::text, s.import_type::text,
         case when s.status = 'partial' and s.summary_json->>'terminalKind' is null
                   and (s.summary_json->>'readyRows' <> '0' or s.summary_json->>'existingTradeSkippedRows' <> '0')
              then 'ready_to_import' else s.status::text end, s.updated_at, s.expires_at,
         (s.deleted_at is null and s.expired_at is null and exists (
           select 1 from portfolio p where p.portfolio_key = s.portfolio_key and p.tenant_key = m.tenant_key
             and p.closed_at is null and p.deleted_at is null))
    from portfolio_import_session s where s.appuser_key = m.appuser_key and s.tenant_key = m.tenant_key`;

export type UnfinishedImport =
  | { format: string; id: number; kind: 'portfolio'; until: string }
  | { format: string; id: string; kind: 'transactions'; until: string };

/** Only steps the web review can reopen without the original file. Never put the id in a link. */
export async function findUnfinishedImport(em: EntityManager, scope: TenantContext, now: Date): Promise<null | UnfinishedImport> {
  const [row] = await em.getConnection().execute<{ format: string; id: string; kind: string; until: Date }[]>(
    `select i.kind, i.id, i.format, least(i.expires_at, i.updated_at + interval '48 hours') as until
       ${importMembership}
       cross join lateral (${importAttempts}) i
      where m.appuser_key = ? and m.tenant_key = ? and ${mayImport}
        and i.usable and (i.expires_at is null or i.expires_at > ?) and i.updated_at > ? and i.updated_at <= ?
        and i.status in ('ready','needs_mapping','needs_column_mapping','needs_asset_review','ready_to_import','parsing')
      order by i.updated_at desc, i.id limit 1`,
    [scope.appuserKey, scope.tenantKey, now, new Date(now.getTime() - RECOVERY_WINDOW_MS), now],
  );
  if (!row) return null;
  const until = new Date(row.until).toISOString();
  return row.kind === 'portfolio'
    ? { format: row.format, id: Number(row.id), kind: 'portfolio', until }
    : { format: row.format, id: row.id, kind: 'transactions', until };
}
