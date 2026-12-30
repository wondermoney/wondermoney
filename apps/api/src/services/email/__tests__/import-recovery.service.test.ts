import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleImportRecoveryJob } from '@app/jobs/import-recovery.worker';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { AppuserAccountType } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { SentEmail } from '@entity/SentEmail';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { type ImportRecoveryRecipient, sendImportRecoveries, sendImportRecoveryEmail } from '@service/email/import-recovery.service';
import { countOptionalEmailsSince, OPTIONAL_EMAIL_WEEKLY_CAP } from '@service/email/recent-optional-email';
import { purgeSentEmails } from '@service/privacy/retention-purge.service';
import { findUnfinishedImport, noteStatementPreview } from '@service/transaction-import/import-recovery';
import { accountLocale } from '@utils/account-language';

vi.mock('@service/email/email', async (original) => ({
  ...await original<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const now = new Date();
const hour = 3600000;
const ago = (hours: number) => new Date(now.getTime() - hours * hour);

describe('recovering the first import', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute(query, params);
  const scope = (home: Household) => ({ appuserKey: home.appuser.appuserKey, tenantKey: home.tenant.tenantKey });
  async function statement(home: Household, status = 'ready', hours = 1) {
    const id = randomUUID();
    await sql(`insert into transaction_import_session (appuser_key,tenant_key,account_key,expires_at,format,public_id,s3_bucket,s3_key,status,created_at,updated_at)
      values (?,?,?,?,'pdf',?,'bucket','private',?,?,?)`,
    [home.appuser.appuserKey, home.tenant.tenantKey, home.account.accountKey, ago(-12), id, status, ago(hours), ago(hours)]);
    return id;
  }
  async function broker(home: Household, status = 'needs_column_mapping') {
    const [portfolio] = await sql(`insert into portfolio (name,currency_key,tenant_key,portfolio_owner_appuser_key,created_at,updated_at)
      values ('Private',?,?,?,now(),now()) returning portfolio_key`, [home.currency.currencyKey, home.tenant.tenantKey, home.appuser.appuserKey]);
    if (!portfolio) throw new Error('Missing portfolio');
    const [session] = await sql(`insert into portfolio_import_session (appuser_key,tenant_key,portfolio_key,correlation_id,s3_bucket,s3_key,status,created_at,updated_at)
      values (?,?,?,?,'bucket','private',?,?,?) returning portfolio_import_session_key`,
    [home.appuser.appuserKey, home.tenant.tenantKey, portfolio['portfolio_key'], randomUUID(), status, ago(2), ago(2)]);
    if (!session) throw new Error('Missing session');
    return Number(session['portfolio_import_session_key']);
  }
  const run = (send: (person: ImportRecoveryRecipient) => Promise<RenderedEmailOutcome>, at = now) =>
    sendImportRecoveries({ em: db.em(), env: { ANALYTICS_OUTBOX_MODE: 'live' }, now: at, send, spacingMs: 0 });
  const accept = (): Promise<RenderedEmailOutcome> => Promise.resolve({ providerMessageIds: ['ok'], type: 'accepted' });

  it('resumes only a recent live review of this member in this household, with no file or account metadata', async () => {
    const home = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), home);
    const other = await seedHousehold(db.em());
    const mine = scope(home);
    const resume = () => findUnfinishedImport(db.em(), mine, now);
    await statement(home, 'ready', 48.01);
    await statement(home, 'cancelled');
    await statement(home, 'failed');
    await statement(home, 'succeeded');
    expect(await resume()).toBeNull();
    const portfolioId = await broker(home);
    expect(await resume()).toMatchObject({ id: portfolioId, kind: 'portfolio' });
    const id = await statement(home);
    expect(await resume()).toEqual({ format: 'pdf', id, kind: 'transactions', until: ago(-12).toISOString() });
    expect(await findUnfinishedImport(db.em(), { ...mine, appuserKey: partner.appuserKey }, now)).toBeNull();
    expect(await findUnfinishedImport(db.em(), { ...mine, tenantKey: other.tenant.tenantKey }, now)).toBeNull();
    await sql('update transaction_import_session set expires_at = ?', [now]);
    expect(await resume()).toMatchObject({ id: portfolioId });
    await sql('update portfolio set closed_at = now()');
    expect(await resume()).toBeNull();
  });

  it('checks private write access, current membership and role even if a session remains', async () => {
    const home = await seedHousehold(db.em());
    const member = await addPartner(db.em(), home);
    const person = { ...home, appuser: member };
    await statement(person);
    await sql('update account set is_private = true');
    expect(await findUnfinishedImport(db.em(), scope(person), now)).toBeNull();
    expect((await run(accept)).sent).toBe(0);
    await sql('update account set is_private = false');
    await sql('update appuser_tenant set role = ? where appuser_key = ?', [HouseholdRole.VIEWER, member.appuserKey]);
    expect(await findUnfinishedImport(db.em(), scope(person), now)).toBeNull();
    expect((await run(accept)).sent).toBe(0);
    await sql('update appuser_tenant set record_active = false, role = ?', [HouseholdRole.MEMBER]);
    expect((await run(accept)).sent).toBe(0);
  });

  it('waits an hour after the last activity including a preview before staging', async () => {
    const home = await seedHousehold(db.em());
    await noteStatementPreview(db.em(), scope(home), ago(0.5));
    expect((await run(accept)).sent).toBe(0);
    expect((await run(accept, ago(-0.5))).sent).toBe(1);
  });

  it('claims once across overlapping runs, even after retention deletes the log and a different import fails', async () => {
    const home = await seedHousehold(db.em());
    await statement(home, 'failed');
    const send = vi.fn(accept);
    await Promise.all([run(send), run(send)]);
    expect(send).toHaveBeenCalledTimes(1);
    const events = await db.em().find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
    expect(events.map((event) => event.properties)).toEqual([{ $insert_id: expect.stringMatching(/^comms_email_sent\.v1:/u), campaign: 'import_recovery', category: 'account_recovery', locale: home.appuser.language }]);
    await purgeSentEmails(db.em(), ago(-32 * 24));
    expect(await db.em().count(SentEmail, {})).toBe(0);
    await sql('delete from transaction_import_session');
    await broker(home, 'failed');
    await run(send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('can send at the weekly limit and counts toward later non-urgent mail', async () => {
    const home = await seedHousehold(db.em());
    const { appuserKey } = scope(home);
    await statement(home, 'failed');
    await sql(`insert into sent_email (appuser_appuser_key,email_type,sent_at,status,attempt_count,created_at,updated_at)
      select ?, 'optional-' || n, now(), 'sent', 1, now(), now() from generate_series(1, ?) as n`, [appuserKey, OPTIONAL_EMAIL_WEEKLY_CAP]);
    expect((await run(accept)).sent).toBe(1);
    expect(await countOptionalEmailsSince(db.em(), appuserKey, ago(7 * 24))).toBe(OPTIONAL_EMAIL_WEEKLY_CAP + 1);
  });

  it('retries a definite temporary refusal, never an unknown delivery', async () => {
    await broker(await seedHousehold(db.em()));
    expect((await run(() => Promise.resolve({ retryable: true, type: 'rejected' }))).postponed).toBe(1);
    expect((await run(() => Promise.resolve({ type: 'unknown' }))).unknown).toBe(1);
    expect((await run(accept)).sent).toBe(0);
  });

  it.each(['cancelled', 'expired', 'partial', 'succeeded', 'importing'])('does not chase a %s session', async (status) => {
    await statement(await seedHousehold(db.em()), status);
    expect((await run(accept)).sent).toBe(0);
  });

  it.each(['commit', 'sync', 'data', 'trade', 'pause', 'category', 'demo', 'recent'] as const)('suppresses after %s', async (reason) => {
    const home = await seedHousehold(db.em());
    await statement(home, 'failed');
    if (reason === 'commit') await broker(home, 'succeeded');
    if (reason === 'recent') await statement(home, 'ready', 0.1);
    if (reason === 'sync') await sql('update account set transactions_refreshed_at = now()');
    if (reason === 'data') await addTransaction(db.em(), home, { amount: 1, date: now, status: 'BOOKED' });
    if (reason === 'trade') {
      await broker(home);
      await sql(`insert into financial_transaction (portfolio_key,tenant_key,appuser_key,quantity,settlement_amount,settlement_currency_key,settlement_unit_amount,internal_transaction_id,transaction_date,created_at,updated_at)
        select portfolio_key, tenant_key, portfolio_owner_appuser_key, 1, 1, currency_key, 1, ?, now(), now(), now() from portfolio`, [randomUUID()]);
    }
    if (reason === 'pause') await sql('update appuser set marketing_opt_out = now()');
    if (reason === 'category') await sql('insert into email_notification_preference (appuser_key,account_recovery_enabled,created_at,updated_at) values (?,false,now(),now())', [home.appuser.appuserKey]);
    if (reason === 'demo') await sql('update appuser set account_type = ?', [AppuserAccountType.DEMO]);
    expect((await run(accept)).sent).toBe(0);
  });

  it.each([
    ['EN', 'How to import a CSV'],
    ['PT', 'Como importar um CSV'],
    ['ES', 'Cómo importar un CSV'],
    ['IT', 'Come importare un CSV'],
    ['FR', 'Comment importer un CSV'],
    ['DE', 'So importieren Sie eine CSV-Datei'],
  ] as const)('gives the same general %s tips after a failure or a saved review without disclosing setup progress', async (language, subject) => {
    await statement(await seedHousehold(db.em()), 'failed');
    await broker(await seedHousehold(db.em()));
    const transport = vi.mocked(sendRenderedEmail).mockClear().mockResolvedValue(await accept());
    await run((person) => sendImportRecoveryEmail({ ...person, language }, (_key, category) => ({
      headers: { 'List-Unsubscribe': `<https://app.example.test/${category}>` },
      url: `https://app.example.test/${category}`,
    })));
    expect(transport).toHaveBeenCalledTimes(2);
    const messages = transport.mock.calls.map(([{ headers, html, subject, text }]) => ({ headers, html, subject, text }));
    expect(messages[0]).toEqual(messages[1]);
    const email = messages[0];
    expect(email?.subject).toBe(subject);
    expect(email?.headers).toEqual({ 'List-Unsubscribe': '<https://app.example.test/ACCOUNT_RECOVERY>' });
    expect(email?.html).toContain(`/${accountLocale(language)}?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=import_recovery"`);
    expect([email?.subject, email?.html, email?.text].join(' ')).not.toMatch(
      /Owner|private|@example.test|Current account|\.pdf|didn.t finish|first import|ficou por concluir|primeira importação|quedó pendiente|primera importación|rimasta in sospeso|prima importazione|restée en suspens|première importation/iu,
    );
  });

  it('keeps a second member’s successful import and private data separate, and respects analytics objections', async () => {
    const home = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), home);
    await statement(home, 'succeeded');
    await addTransaction(db.em(), home, { amount: 1, date: now, status: 'BOOKED' });
    await sql('update account set is_private = true');
    await broker({ ...home, appuser: partner });
    await sql('update appuser set analytics_objected_at = now()');
    const sent: number[] = [];
    await run((person) => { sent.push(person.appuserKey); return accept(); });
    expect(sent).toEqual([partner.appuserKey]);
    expect(await db.em().count(AnalyticsOutbox, {})).toBe(0);
  });

  it('rechecks consent before the next send in the same batch', async () => {
    await broker(await seedHousehold(db.em()));
    await statement(await seedHousehold(db.em()));
    const result = await run(async () => {
      await sql('update appuser set marketing_opt_out = now()');
      return accept();
    });
    expect(result).toMatchObject({ due: 2, sent: 1 });
  });

  it('offers partial broker reviews that still have ready rows, and stops after partial success', async () => {
    const home = await seedHousehold(db.em());
    const id = await broker(home, 'partial');
    await sql(`update portfolio_import_session set summary_json = '{"readyRows":1}'`);
    expect(await findUnfinishedImport(db.em(), scope(home), now)).toMatchObject({ id });
    await sql(`update portfolio_import_session set summary_json = '{"readyRows":1,"terminalKind":"partial_success"}'`);
    expect(await findUnfinishedImport(db.em(), scope(home), now)).toBeNull();
    expect((await run(accept)).sent).toBe(0);
  });

  it('does nothing without storage or a provider', async () => {
    expect(await handleImportRecoveryJob({ env: { SMTP_HOST: 'smtp.example.test' } })).toBeNull();
    expect(await handleImportRecoveryJob({ env: {} })).toBeNull();
  });
});
