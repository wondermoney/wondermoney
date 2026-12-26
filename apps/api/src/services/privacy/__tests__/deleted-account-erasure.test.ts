import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addAccount, addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { AccountOwnership } from '@entity/AccountOwnership';
import { ApiToken } from '@entity/ApiToken';
import { Appuser } from '@entity/Appuser';
import { AppuserAccountPosition } from '@entity/AppuserAccountPosition';
import { AppuserOnboarding } from '@entity/AppuserOnboarding';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { AssistantAuditEventType, AssistantAuditLog, AssistantAuditSource } from '@entity/AssistantAuditLog';
import { AssistantConsent } from '@entity/AssistantConsent';
import { AssistantProposal, AssistantProposalKind, AssistantProposalSource } from '@entity/AssistantProposal';
import { EnableBankingCredential, EnableBankingCredentialStatus } from '@entity/EnableBankingCredential';
import { MobilePairing } from '@entity/MobilePairing';
import { Onboarding } from '@entity/Onboarding';
import { RuleSuggestionDismissal } from '@entity/RuleSuggestionDismissal';
import { SentEmail } from '@entity/SentEmail';
import { Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { TransactionAttachmentUpload } from '@entity/TransactionAttachmentUpload';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import { Watchlist } from '@entity/Watchlist';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';

import { eraseDeletedAccounts } from '../deleted-account-erasure';
import { runRetentionPurge } from '../retention-purge.service';
import type { RetentionStorage } from '../retention-storage';

/*
 * Thirty days after an owner deletes their account, the household it dissolved is erased: every
 * row of it, in every table, and the files stored for it, with the anonymised account record. A
 * household that still has members is never touched, and a deleted member of one keeps only the
 * placeholder record its rows point at.
 */
describe('erasing what an account deletion left, 30 days on', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  const now = new Date('2026-11-28T04:20:00Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  function storage(options: { fail?: boolean } = {}) {
    const deleted: string[] = [];
    const store: RetentionStorage & { deleted: string[] } = {
      deleted,
      deleteObject: (bucket, key) => (options.fail ? Promise.reject(new Error('store unavailable')) : Promise.resolve(void deleted.push(`${bucket}/${key}`))),
      filesBucket: () => 'files',
      isEnabled: () => true,
    };
    return store;
  }

  async function deleteAccount(member: Appuser, at: Date, fileStorage?: RetentionStorage) {
    // Loaded by the manager the deletion's transaction forks from, as the request's own user is.
    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: member.appuserKey }, { filters: false });
    await deleteWonderMoneyAccount(appuser, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, fileStorage, now: at, sentry: { captureException: vi.fn() } });
  }

  /** An attachment upload the API issued to `member` in `household`, never confirmed. */
  async function unconfirmedUpload(household: Household, member: Appuser, storageKey: string, expiresAt: Date) {
    const transaction = await addTransaction(db.em(), household, { amount: -3, date: daysAgo(40), status: 'BOOKED' });
    const em = db.em();
    em.create(TransactionAttachmentUpload, { appuserKey: member, expiresAt, storageKey, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    await em.flush();
  }

  /** A household with the kinds of rows a real one has: categories, merchants, transfers, shares, files. */
  async function furnish(household: Household, label: string) {
    const em = db.em();
    const partner = await addPartner(em, household);
    const category = await addCategory(em, household, `Groceries ${label}`);
    const merchant = await addMerchant(em, household, `Shop ${label}`);
    const spend = await addTransaction(em, household, { amount: -42, category, date: daysAgo(60), merchant, status: 'BOOKED' });
    const out = await addTransaction(em, household, { amount: -100, date: daysAgo(50), status: 'BOOKED' });
    const into = await addTransaction(em, household, { amount: 100, date: daysAgo(50), status: 'BOOKED' });
    const linked = db.em();
    const [a, b] = await Promise.all([linked.findOneOrFail(Transaction, { transactionKey: out.transactionKey }, { filters: false }), linked.findOneOrFail(Transaction, { transactionKey: into.transactionKey }, { filters: false })]);
    a.transferCounterpartKey = b;
    b.transferCounterpartKey = a;
    linked.create(AccountOwnership, { accountKey: household.account, appuserKey: household.appuser, basisPoints: 5000, tenantKey: household.tenant }, { partial: true });
    linked.create(AccountOwnership, { accountKey: household.account, appuserKey: partner, basisPoints: 5000, tenantKey: household.tenant }, { partial: true });
    linked.create(AppuserTransactionCategory, { appuserKey: partner, categoryKey: category, source: Source.USER, transactionKey: into }, { partial: true });
    linked.create(TransactionAttachment, { contentType: 'image/png', fileName: 'receipt.png', sizeBytes: 10, storageKey: `attachments/${label}.png`, tenantKey: household.tenant, transactionKey: spend, uploadedByAppuserKey: household.appuser }, { partial: true });
    linked.create(TransactionOCRImport, { appuserKey: household.appuser, fileKey: `wmocr/${label}.png`, fileUrl: `https://files.example.test/files/wmocr/${label}.png`, status: TransactionOCRImportStatus.SUCCESS, tenantKey: household.tenant, tokensSpent: 10, transactionKey: spend }, { partial: true });
    linked.create(SentEmail, { appuser: household.appuser, emailType: `wi:w:2026-W${label.length}`, sentAt: daysAgo(70), status: 'sent' }, { partial: true });
    await linked.flush();
    return { category, merchant, partner, transactions: [spend, out, into] };
  }

  const query = (sql: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, unknown>[]>(sql, params);

  /** Every row, in every table with a household key, that belongs to `tenantKey`. */
  async function householdRows(tenantKey: number) {
    const tables = await query(`select table_name as name from information_schema.columns where table_schema = 'public' and column_name = 'tenant_key' order by 1`);
    const out: Record<string, string> = {};
    for (const { name } of tables) {
      const [row] = await query(`select count(*)::int as n, md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as h from public."${String(name)}" t where t.tenant_key = ?`, [tenantKey]);
      if (Number(row?.['n']) > 0) out[String(name)] = `${String(row?.['n'])}:${String(row?.['h'])}`;
    }
    const [tenant] = await query('select md5(t::text) as h from public.tenant t where tenant_key = ?', [tenantKey]);
    if (tenant) out['tenant'] = String(tenant['h']);
    return out;
  }

  /** Tables only the person a row belongs to ever sees, with the column that names them. */
  const PERSONAL_TABLES = {
    api_token: 'appuser_key',
    appuser_account_position: 'appuser_key',
    appuser_onboarding: 'appuser_key',
    assistant_consent: 'appuser_key',
    assistant_proposal: 'appuser_key',
    mobile_pairing: 'appuser_key',
    rule_suggestion_dismissal: 'appuser_key',
    watchlist: 'appuser_key',
  };

  /** One row of `person` in each table kept per household, about the household's own account and transaction. */
  async function personalRowsIn(household: Household, person: Appuser) {
    const transaction = await addTransaction(db.em(), household, { amount: -7, date: daysAgo(45), status: 'BOOKED' });
    const em = db.em();
    const unique = `${household.tenant.tenantKey}-${person.appuserKey}`;
    const owned = { appuserKey: person, tenantKey: household.tenant };
    const token = em.create(ApiToken, { ...owned, expiresAt: now, name: 'Sheet', prefix: 'wm_pat_test', scopes: ['mcp:propose'], secretHash: `token-${unique}` }, { partial: true });
    em.create(AssistantProposal, { ...owned, apiTokenKey: token, expiresAt: now, kind: AssistantProposalKind.UPDATE_TRANSACTION_NOTE, payload: { note: 'Gift', transactionId: transaction.transactionKey }, source: AssistantProposalSource.MCP, summary: 'Set the note on 1 transaction' }, { partial: true });
    em.create(AssistantConsent, { ...owned, assistantEnabled: true }, { partial: true });
    em.create(Watchlist, { ...owned, symbol: 'AAPL' }, { partial: true });
    em.create(AppuserAccountPosition, { accountKey: household.account, appuserKey: person, position: 1 }, { partial: true });
    await em.flush();
  }

  /** One row of `person` in each table that has no household. */
  async function personalRowsOf(person: Appuser) {
    const em = db.em();
    const step = (await em.findOne(Onboarding, { step: 1 })) ?? em.create(Onboarding, { description: 'Start', step: 1 }, { partial: true });
    em.create(AppuserOnboarding, { appuserKey: person, onboardingKey: step });
    em.create(MobilePairing, { appuserKey: person, codeHash: `code-${person.appuserKey}`, deviceLabel: 'Phone', expiresAt: now }, { partial: true });
    em.create(RuleSuggestionDismissal, { appuserKey: person, fingerprint: `rule-${person.appuserKey}` }, { partial: true });
    await em.flush();
  }

  /** How many rows `person` has in each of {@link PERSONAL_TABLES}, those with none left out. */
  async function personalRowsLeft(person: Appuser) {
    const out: Record<string, number> = {};
    for (const [table, owner] of Object.entries(PERSONAL_TABLES)) {
      const [row] = await query(`select count(*)::int as n from ${table} where ${owner} = ?`, [person.appuserKey]);
      if (Number(row?.['n']) > 0) out[table] = Number(row?.['n']);
    }
    return out;
  }

  const transactionsLeft = async (keys: number[]) => (await query(`select transaction_key from "transaction" where transaction_key in (${keys.map(() => '?').join(', ')})`, keys)).length;
  const appuserExists = async (key: number) => (await query('select 1 from appuser where appuser_key = ?', [key])).length > 0;

  it('forgets the login id as soon as the deletion succeeds', async () => {
    const { appuser } = await seedHousehold(db.em());
    await deleteAccount(appuser, daysAgo(1));
    expect(await query('select * from pending_login_deletion')).toEqual([]);
  });

  async function leaveLoginBehind() {
    const { appuser, tenant } = await seedHousehold(db.em());
    const login = appuser.externalUserId;
    await query('insert into better_auth."user" (id, name, email, "emailVerified") values (?, ?, ?, true)', [login, 'Owner', appuser.emailAddress]);
    const person = await DI.em.findOneOrFail(Appuser, { appuserKey: appuser.appuserKey });
    const deleteUser = vi.fn().mockRejectedValue(new Error('unavailable'));
    await deleteWonderMoneyAccount(person, { adminEmail: vi.fn(), authAdmin: { deleteUser }, now: daysAgo(31), sentry: { captureException: vi.fn() } });
    expect(deleteUser).toHaveBeenCalledWith(login);
    expect(await query('select id from better_auth."user" where id = ?', [login])).toHaveLength(1);
    return { appuser, login, tenant };
  }

  it('retries a login that survived deletion without keeping the account or its household through another failure', async () => {
    const { appuser, login, tenant } = await leaveLoginBehind();
    await query("create or replace function wm_test_refuse_login() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$");
    await query('create trigger wm_test_refuse_login before delete on better_auth."user" for each row execute function wm_test_refuse_login()');
    try {
      const result = await runRetentionPurge({ em: db.em(), now, storage: storage() });
      expect(result.failed).toEqual(['deletedLogins']);
      expect(await query('select login_id from pending_login_deletion')).toEqual([{ login_id: login }]);
      expect(await appuserExists(appuser.appuserKey)).toBe(false);
      expect(await householdRows(tenant.tenantKey)).toEqual({});
      expect(await query('select id from better_auth."user" where id = ?', [login])).toHaveLength(1);
    } finally {
      await query('drop trigger wm_test_refuse_login on better_auth."user"');
    }

    await runRetentionPurge({ em: db.em(), now: daysAgo(-1), storage: storage() });
    expect(await query('select id from better_auth."user" where id = ?', [login])).toHaveLength(0);
    expect(await query('select * from pending_login_deletion')).toEqual([]);
  });

  it.each(['account', 'session'])('leaves a login in use again by a new %s alone and forgets its id', async (reuse) => {
    const { login } = await leaveLoginBehind();
    if (reuse === 'account') {
      const current = await seedHousehold(db.em());
      await query('update appuser set external_user_id = ? where appuser_key = ?', [login, current.appuser.appuserKey]);
    } else {
      await query('insert into better_auth.session (id, "userId", token, "createdAt", "updatedAt", "expiresAt") values (?, ?, ?, ?, ?, ?)', [login, login, login, daysAgo(3), now, daysAgo(-2)]);
    }

    await runRetentionPurge({ em: db.em(), now, storage: storage() });
    expect(await query('select id from better_auth."user" where id = ?', [login])).toHaveLength(1);
    expect(await query('select * from pending_login_deletion')).toEqual([]);
  });

  it('erases a household its owner dissolved 31 days ago, with its files and the owner record, and leaves every other household alone', async () => {
    const ours = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const recent = await seedHousehold(db.em());
    const our = await furnish(ours, 'ours');
    await furnish(theirs, 'theirs');
    await furnish(recent, 'recent');
    await deleteAccount(ours.appuser, daysAgo(31));
    await deleteAccount(recent.appuser, daysAgo(29));
    const theirsBefore = await householdRows(theirs.tenant.tenantKey);
    const recentBefore = await householdRows(recent.tenant.tenantKey);

    const files = storage();
    const result = await eraseDeletedAccounts({ em: db.em(), now, storage: files });

    expect(result).toMatchObject({ accounts: 1, failed: 0, households: 1, keptAccounts: 0 });
    expect(await householdRows(ours.tenant.tenantKey)).toEqual({});
    // Transactions point at their household `on delete set null`: they are erased, not orphaned.
    expect(await transactionsLeft(our.transactions.map((row) => row.transactionKey))).toBe(0);
    expect(await query('select 1 from category where category_key = ?', [our.category.categoryKey])).toHaveLength(0);
    expect(await query('select 1 from transaction_merchant where transaction_merchant_key = ?', [our.merchant.transactionMerchantKey])).toHaveLength(0);
    expect(await query('select 1 from sent_email where appuser_appuser_key = ?', [ours.appuser.appuserKey])).toHaveLength(0);
    expect(await appuserExists(ours.appuser.appuserKey)).toBe(false);
    // The member of the dissolved household is a person of their own: only their place in it goes.
    expect(await appuserExists(our.partner.appuserKey)).toBe(true);
    expect(files.deleted.sort()).toEqual(['files/attachments/ours.png', 'files/wmocr/ours.png']);

    expect(await householdRows(theirs.tenant.tenantKey)).toEqual(theirsBefore);
    // Deleted 29 days ago: not yet.
    expect(await householdRows(recent.tenant.tenantKey)).toEqual(recentBefore);
    expect(await appuserExists(recent.appuser.appuserKey)).toBe(true);

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ accounts: 0, households: 0 });
  });

  it('keeps a deleted member of a household that goes on as a bare placeholder, and the household as it was', async () => {
    const household = await seedHousehold(db.em());
    await furnish(household, 'shared');
    const member = await addPartner(db.em(), household);
    await addTransaction(db.em(), household, { amount: -5, appuser: member, date: daysAgo(40), status: 'BOOKED' });
    const em = db.em();
    const record = await em.findOneOrFail(Appuser, { appuserKey: member.appuserKey });
    record.preferences = { dashboardLayout: ['net-worth'] };
    record.onboardingCompletedAt = daysAgo(90);
    await em.flush();
    await deleteAccount(member, daysAgo(31));
    const before = await householdRows(household.tenant.tenantKey);

    const result = await eraseDeletedAccounts({ em: db.em(), now, storage: storage() });

    expect(result).toMatchObject({ accounts: 0, households: 0, keptAccounts: 1 });
    expect(await householdRows(household.tenant.tenantKey)).toEqual(before);
    const kept = await db.em().findOneOrFail(Appuser, { appuserKey: member.appuserKey }, { filters: false });
    expect(kept).toMatchObject({ emailAddress: `deleted+${member.appuserKey}@deleted.invalid`, firstName: 'Deleted', lastName: 'User', preferences: {} });
    expect(kept.onboardingCompletedAt ?? null).toBeNull();
  });

  it("erases a deleted member's watchlist in every household that goes on, and nobody else's", async () => {
    const current = await seedHousehold(db.em());
    const earlier = await seedHousehold(db.em());
    const member = await addPartner(db.em(), current);
    const stays = await addPartner(db.em(), current);
    const recent = await addPartner(db.em(), current);
    const em = db.em();
    for (const [appuser, tenant] of [[member, current.tenant], [member, earlier.tenant], [stays, current.tenant], [recent, current.tenant], [earlier.appuser, earlier.tenant]] as const) {
      em.create(Watchlist, { appuserKey: appuser, symbol: 'AAPL', tenantKey: tenant }, { partial: true });
    }
    await em.flush();
    await deleteAccount(member, daysAgo(31));
    await deleteAccount(recent, daysAgo(29));

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ failed: 0, households: 0, keptAccounts: 1, rows: 2 });

    const left = await query('select appuser_key from watchlist order by watchlist_key');
    expect(left.map((row) => row['appuser_key'])).toEqual([stays.appuserKey, recent.appuserKey, earlier.appuser.appuserKey]);
  });

  it('erases what only a deleted member could see, in the household they were in and one they had left, and nothing of anybody else', async () => {
    const current = await seedHousehold(db.em());
    const left = await seedHousehold(db.em());
    const member = await addPartner(db.em(), current);
    const stays = await addPartner(db.em(), current);
    const recent = await addPartner(db.em(), current);
    const em = db.em();
    em.create(AppuserTenant, { appuserKey: member, deletedAt: daysAgo(80), recordActive: false, role: HouseholdRole.MEMBER, tenantKey: left.tenant }, { partial: true });
    await em.flush();
    const memberAccount = await addAccount(db.em(), current, { owner: member });
    for (const [household, person] of [[current, member], [left, member], [current, stays], [current, recent], [left, left.appuser]] as const) await personalRowsIn(household, person);
    for (const person of [member, stays, recent]) await personalRowsOf(person);
    await deleteAccount(member, daysAgo(31));
    await deleteAccount(recent, daysAgo(29));
    const others = [stays, recent, left.appuser];
    const othersBefore = await Promise.all(others.map(personalRowsLeft));
    const shared = async () => query('select md5(t::text) as h from "transaction" t union all select md5(a::text) from account a order by 1');
    const sharedBefore = await shared();
    expect(Object.keys(await personalRowsLeft(member)).sort()).toEqual(Object.keys(PERSONAL_TABLES).sort());

    // Five tables in each of two households, three with no household.
    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ failed: 0, households: 0, keptAccounts: 1, rows: 13 });

    expect(await personalRowsLeft(member)).toEqual({});
    expect(await Promise.all(others.map(personalRowsLeft))).toEqual(othersBefore);
    expect(await shared()).toEqual(sharedBefore);
    expect(await query('select 1 from account where account_key = ?', [memberAccount.accountKey])).toHaveLength(1);
  });

  it("keeps an audit log row that names a deleted person's API token, without the token", async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    await personalRowsIn(household, member);
    const em = db.em();
    const token = await em.findOneOrFail(ApiToken, { appuserKey: member }, { filters: false });
    const log = em.create(AssistantAuditLog, { apiTokenKey: token, appuserKey: member, conversationId: 'mcp:1', eventType: AssistantAuditEventType.TOOL_CALLED, source: AssistantAuditSource.MCP, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    const row = () => query('select api_token_key from assistant_audit_log where assistant_audit_log_key = ?', [log.assistantAuditLogKey]);
    expect(await row()).toEqual([{ api_token_key: token.apiTokenKey }]);
    await deleteAccount(member, daysAgo(31));

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ failed: 0, keptAccounts: 1 });

    expect(await personalRowsLeft(member)).toEqual({});
    expect(await row()).toEqual([{ api_token_key: null }]);
  });

  it("erases them for someone whose record an earlier run already kept, and finds nothing on the run after", async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    await deleteAccount(member, daysAgo(60));
    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ keptAccounts: 1, rows: 0 });
    // As an earlier version's run left them: the record cleared, these rows still there.
    await personalRowsIn(household, member);
    await personalRowsOf(member);

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ failed: 0, keptAccounts: 1, rows: 8 });
    expect(await personalRowsLeft(member)).toEqual({});
    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ failed: 0, keptAccounts: 1, rows: 0 });
  });

  it('counts a kept person it erased rows of against the per-run limit, and not one with nothing left', async () => {
    const household = await seedHousehold(db.em());
    const members: Appuser[] = [];
    for (let index = 0; index < 4; index += 1) members.push(await addPartner(db.em(), household));
    // The last two have nothing to erase.
    for (const member of members.slice(0, 2)) await personalRowsOf(member);
    for (const member of members) await deleteAccount(member, daysAgo(40));

    expect(await eraseDeletedAccounts({ em: db.em(), maxAccounts: 1, now, storage: storage() })).toMatchObject({ more: true, rows: 3 });
    expect(await eraseDeletedAccounts({ em: db.em(), maxAccounts: 2, now, storage: storage() })).toMatchObject({ keptAccounts: 4, more: false, rows: 3 });
    for (const member of members) expect(await personalRowsLeft(member)).toEqual({});
  });

  it("erases a kept person's rows in the run that refuses somebody else", async () => {
    const other = await seedHousehold(db.em());
    const refused = await seedHousehold(db.em());
    const { merchant } = await furnish(refused, 'refused');
    await addTransaction(db.em(), other, { amount: -1, date: daysAgo(40), merchant, status: 'BOOKED' });
    const member = await addPartner(db.em(), other);
    await personalRowsIn(other, member);
    await personalRowsIn(refused, refused.appuser);
    await deleteAccount(refused.appuser, daysAgo(31));
    await deleteAccount(member, daysAgo(31));
    const refusedBefore = await personalRowsLeft(refused.appuser);

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ failed: 1, keptAccounts: 1, rows: 5 });

    expect(await personalRowsLeft(member)).toEqual({});
    expect(await personalRowsLeft(refused.appuser)).toEqual(refusedBefore);
  });

  it("keeps a former member's own Enable Banking key, which follows them, and erases the owner's", async () => {
    const household = await seedHousehold(db.em());
    const { partner } = await furnish(household, 'keys');
    const em = db.em();
    const key = (appuser: Appuser) => em.create(EnableBankingCredential, { applicationId: `app-${appuser.appuserKey}`, appuserKey: appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', status: EnableBankingCredentialStatus.ACTIVE, tenantKey: household.tenant }, { partial: true });
    const partnerKey = key(partner);
    const ownerKey = key(household.appuser);
    await em.flush();
    await deleteAccount(household.appuser, daysAgo(31));

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ accounts: 1, households: 1 });
    expect(await query('select tenant_key from enable_banking_credential where enable_banking_credential_key = ?', [partnerKey.enableBankingCredentialKey])).toEqual([{ tenant_key: null }]);
    expect(await query('select 1 from enable_banking_credential where enable_banking_credential_key = ?', [ownerKey.enableBankingCredentialKey])).toHaveLength(0);
  });

  it('erases a dissolved household\'s unconfirmed attachment uploads with their files', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    await unconfirmedUpload(household, member, `wmattachments/${household.tenant.tenantKey}/u/pending.png`, now);
    await deleteAccount(household.appuser, daysAgo(31));

    const files = storage();
    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: files })).toMatchObject({ failed: 0, households: 1 });

    expect(await query('select 1 from transaction_attachment_upload')).toHaveLength(0);
    expect(files.deleted).toContain(`files/wmattachments/${household.tenant.tenantKey}/u/pending.png`);
  });

  it('deletes the unconfirmed uploads of a deleted account, with their files, so a household it left does not hold up erasing its record', async () => {
    const left = await seedHousehold(db.em());
    const own = await seedHousehold(db.em());
    // Issued while the owner was still a member of the household they later left.
    await unconfirmedUpload(left, own.appuser, `wmattachments/${left.tenant.tenantKey}/u/left-behind.png`, new Date(now.getTime() + 60_000));
    const atDeletion = storage();
    await deleteAccount(own.appuser, daysAgo(31), atDeletion);

    expect(await query('select 1 from transaction_attachment_upload where appuser_key = ?', [own.appuser.appuserKey])).toHaveLength(0);
    expect(atDeletion.deleted).toEqual([`files/wmattachments/${left.tenant.tenantKey}/u/left-behind.png`]);
    const leftBefore = await householdRows(left.tenant.tenantKey);

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ accounts: 1, failed: 0, households: 1 });
    expect(await appuserExists(own.appuser.appuserKey)).toBe(false);
    expect(await householdRows(left.tenant.tenantKey)).toEqual(leftBefore);
  });

  it('keeps a receipt file that another household still has as an attachment', async () => {
    const dissolved = await seedHousehold(db.em());
    const next = await seedHousehold(db.em());
    const member = await addPartner(db.em(), dissolved);
    const em = db.em();
    // Scanned while in the dissolved household and left unreviewed...
    const scan = em.create(TransactionOCRImport, { appuserKey: member, fileKey: 'wmocr/moved.png', fileUrl: '', status: TransactionOCRImportStatus.STARTED, tenantKey: dissolved.tenant, tokensSpent: 1 }, { partial: true });
    await em.flush();
    // ...then confirmed from the next household: its attachment is the same stored object.
    const transaction = await addTransaction(db.em(), next, { amount: -9, date: daysAgo(10), status: 'BOOKED' });
    const attaching = db.em();
    attaching.create(TransactionAttachment, { contentType: 'image/png', fileName: 'receipt', sizeBytes: 10, storageKey: 'wmocr/moved.png', tenantKey: next.tenant, transactionKey: transaction, uploadedByAppuserKey: member }, { partial: true });
    await attaching.flush();
    await deleteAccount(dissolved.appuser, daysAgo(31));

    const files = storage();
    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: files })).toMatchObject({ failed: 0, households: 1 });

    expect(await query('select 1 from transaction_ocr_import where transaction_ocrimport_key = ?', [scan.transactionOCRImportKey])).toHaveLength(0);
    expect(await query('select tenant_key from transaction_attachment where storage_key = ? and deleted_at is null', ['wmocr/moved.png'])).toEqual([{ tenant_key: next.tenant.tenantKey }]);
    expect(files.deleted).not.toContain('files/wmocr/moved.png');
  });

  it('leaves a dissolved household alone once someone is an active member of it again', async () => {
    const household = await seedHousehold(db.em());
    const { partner } = await furnish(household, 'rejoined');
    await deleteAccount(household.appuser, daysAgo(31));
    const em = db.em();
    const membership = await em.findOneOrFail(AppuserTenant, { appuserKey: partner, tenantKey: household.tenant }, { filters: false });
    membership.recordActive = true;
    membership.deletedAt = undefined;
    await em.flush();
    const before = await householdRows(household.tenant.tenantKey);

    const result = await eraseDeletedAccounts({ em: db.em(), now, storage: storage() });

    expect(result).toMatchObject({ households: 0, keptHouseholds: 1 });
    expect(await householdRows(household.tenant.tenantKey)).toEqual(before);
    expect(await appuserExists(household.appuser.appuserKey)).toBe(true);
  });

  it('erases nothing of a household when another household has a row pointing into it', async () => {
    const ours = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const { merchant } = await furnish(ours, 'linked');
    // A cross-household reference no code should create: erasing would change their transaction.
    await addTransaction(db.em(), theirs, { amount: -1, date: daysAgo(40), merchant, status: 'BOOKED' });
    await deleteAccount(ours.appuser, daysAgo(31));
    const oursBefore = await householdRows(ours.tenant.tenantKey);
    const theirsBefore = await householdRows(theirs.tenant.tenantKey);
    const warn = vi.fn();

    const result = await eraseDeletedAccounts({ em: db.em(), logger: { info: vi.fn(), warn }, now, storage: storage() });

    expect(result).toMatchObject({ accounts: 0, failed: 1, households: 0 });
    expect(await householdRows(ours.tenant.tenantKey)).toEqual(oursBefore);
    expect(await householdRows(theirs.tenant.tenantKey)).toEqual(theirsBefore);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ appuserKey: ours.appuser.appuserKey, refused: true }), expect.any(String));
  });

  it('erases nothing while the file store refuses, and everything on the run after', async () => {
    const household = await seedHousehold(db.em());
    await furnish(household, 'stored');
    await deleteAccount(household.appuser, daysAgo(31));
    const before = await householdRows(household.tenant.tenantKey);

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage({ fail: true }) })).toMatchObject({ failed: 1, households: 0 });
    expect(await householdRows(household.tenant.tenantKey)).toEqual(before);

    expect(await eraseDeletedAccounts({ em: db.em(), now, storage: storage() })).toMatchObject({ accounts: 1, failed: 0, households: 1 });
    expect(await householdRows(household.tenant.tenantKey)).toEqual({});
  });

  it('counts a refused person against the per-run limit, and starts somewhere else the next day', async () => {
    const other = await seedHousehold(db.em());
    const refused: Household[] = [];
    for (let index = 0; index < 2; index += 1) {
      const household = await seedHousehold(db.em());
      const { merchant } = await furnish(household, `refused${index}`);
      await addTransaction(db.em(), other, { amount: -1, date: daysAgo(40), merchant, status: 'BOOKED' });
      refused.push(household);
    }
    const clean = await seedHousehold(db.em());
    for (const household of [...refused, clean]) await deleteAccount(household.appuser, daysAgo(40));

    const runs = [];
    for (let day = 0; day < 3; day += 1) {
      runs.push(await eraseDeletedAccounts({ em: db.em(), maxAccounts: 1, now: new Date(now.getTime() + day * 24 * 60 * 60 * 1000), storage: storage() }));
    }

    for (const run of runs) expect(run.accounts + run.failed).toBe(1);
    expect(await appuserExists(clean.appuser.appuserKey)).toBe(false);
  });

  it('works through a bounded number of people per run', async () => {
    const households: Household[] = [];
    for (let index = 0; index < 3; index += 1) households.push(await seedHousehold(db.em()));
    for (const household of households) await deleteAccount(household.appuser, daysAgo(40));

    expect(await eraseDeletedAccounts({ em: db.em(), maxAccounts: 2, now, storage: storage() })).toMatchObject({ accounts: 2, more: true });
    expect(await eraseDeletedAccounts({ em: db.em(), maxAccounts: 2, now, storage: storage() })).toMatchObject({ accounts: 1, more: false });
    for (const household of households) expect(await appuserExists(household.appuser.appuserKey)).toBe(false);
  });
});
