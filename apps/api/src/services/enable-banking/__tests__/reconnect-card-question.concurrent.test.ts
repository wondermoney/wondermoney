import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import { AccountType } from '@entity/AccountType';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExistingAccountOffer } from '@entity/ExistingAccountOffer';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { leaveOrRemoveMember } from '@service/household/household-membership.service';
import { lockAccounts } from '@service/transaction/transaction-lock';
import { getRef } from '@utils/em-helpers';
import { buildEnableBankingInstitutionRecordId } from '@utils/enable-banking-institution-id';

import { createInitialEnableBankingAccounts } from '../enable-banking-initial-accounts.service';
import { decideExistingAccountOffer } from '../existing-account-offer.service';
import { completeLegacyBankMigration, stageLegacyBankMigration } from '../legacy-bank-migration.service';
import { answerReconnectCardQuestion } from '../reconnect-card-question.service';

/*
 * An answer moves the person's card onto the question's connection while a Reconnect of that
 * connection may be retiring it for holding no account. Whichever comes first, the card must never
 * end up on a retired connection: the retirement waits for an answer in flight and then keeps the
 * connection, and an answer that comes second finds the connection gone. Real sessions on a real
 * Postgres, one of them held open mid-change.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('answering a card question while its connection is being retired', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const BANK = { country: 'PT', name: 'Test Bank' };
  let sequence = 0;

  async function connection(em: EntityManager, household: Pick<Household, 'appuser' | 'tenant'>, status: EnableBankingConnectionStatus, reconnects?: EnableBankingConnection) {
    sequence += 1;
    const created = em.create(EnableBankingConnection, {
      accessValidUntil: new Date(Date.now() + (status === EnableBankingConnectionStatus.LINKED ? 90 : -1) * 24 * 60 * 60 * 1000),
      appuserKey: household.appuser,
      aspspCountry: BANK.country,
      aspspName: BANK.name,
      ...(reconnects ? { reconnectsEnableBankingConnectionKey: getRef(em, EnableBankingConnection, reconnects.enableBankingConnectionKey) } : {}),
      sessionId: `session-concurrent-${sequence}`,
      state: `state-concurrent-${sequence}`,
      status,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return created;
  }

  const card = (uid: string) => ({ cash_account_type: 'CARD', currency: 'EUR', identification_hash: 'hash-card', name: 'Visa Classic', uid });

  /** A card linked before hashes were stored and renamed, then a Reconnect that asks about it. */
  async function askedAboutRenamedCard({ asPartner = false, besideAnother = false } = {}) {
    const em = db.em().fork();
    const seeded = await seedHousehold(em);
    const household = asPartner ? { ...seeded, appuser: await addPartner(em, seeded) } : seeded;
    const creditCard = await em.findOne(AccountType, { description: 'CREDIT_CARD' }) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    const institutionId = buildEnableBankingInstitutionRecordId(BANK);
    const institution = await em.findOne(AccountFinancialInstitution, { id: institutionId })
      ?? em.create(AccountFinancialInstitution, { displayName: BANK.name, id: institutionId, name: BANK.name, provider: AccountFinancialInstitutionProvider.ENABLE_BANKING }, { partial: true });
    const old = await connection(em, household, EnableBankingConnectionStatus.EXPIRED);
    if (besideAnother) {
      em.create(Account, { accountFinancialInstitutionKey: institution, accountId: 'current-old', accountName: 'Current', accountNumber: 'PT50000201231234567890154', accountOwnerAppuserKey: household.appuser, balance: 0, closed: false, currencyKey: household.currency, enableBankingConnectionKey: old, isPrivate: false, tenantKey: household.tenant }, { partial: true });
      await em.flush();
    }
    const renamed = em.create(Account, {
      accountFinancialInstitutionKey: institution,
      accountId: 'card-old',
      accountName: 'Cartão da Maria',
      accountOwnerAppuserKey: household.appuser,
      accountTypeKey: creditCard,
      balance: 0,
      closed: false,
      currencyKey: household.currency,
      enableBankingConnectionKey: old,
      isPrivate: false,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    const renewing = await connection(em, household, EnableBankingConnectionStatus.LINKED, old);
    expect((await createInitialEnableBankingAccounts(em, renewing, [card('card-new')])).questionsHeld).toBe(1);
    const question = await em.findOneOrFail(ReconnectCardQuestion, { enableBankingConnectionKey: renewing }, { filters: false });
    return { household, old, question, renamed, renewing };
  }

  const reload = (key: number) => db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: key }, { filters: false });
  const accountOn = async (account: Account) => (await db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).enableBankingConnectionKey?.enableBankingConnectionKey;

  it('keeps a connection an answer is moving an account onto, instead of retiring it as empty', async () => {
    const { household, renamed, renewing } = await askedAboutRenamedCard();
    // The person pressed Reconnect on that connection before answering; the bank sends them back now.
    const em = db.em().fork();
    const again = await connection(em, household, EnableBankingConnectionStatus.LINKED, await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { filters: false }));
    // The answer is mid-flight: it holds the connection and has moved the card onto it, uncommitted.
    const answer = db.em().fork();
    await answer.begin();
    await answer.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    await answer.nativeUpdate(Account, { accountKey: renamed.accountKey }, { enableBankingConnectionKey: getRef(answer, EnableBankingConnection, renewing.enableBankingConnectionKey) }, { filters: false });

    // Meanwhile a Reconnect of that connection carries its question over and would retire it.
    let linked = false;
    const link = createInitialEnableBankingAccounts(em, again, [card('card-again')]).then(() => { linked = true; });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(linked).toBe(false);
    await answer.commit();
    await link;

    expect((await reload(renewing.enableBankingConnectionKey)).deletedAt).toBeFalsy();
    expect(await accountOn(renamed)).toBe(renewing.enableBankingConnectionKey);
  });

  it('refuses an answer for a connection retired while it waited, and leaves the card where it was', async () => {
    const { household, old, question, renamed, renewing } = await askedAboutRenamedCard();
    // A retirement is mid-flight: it holds the connection and has marked it removed, uncommitted.
    const retire = db.em().fork();
    await retire.begin();
    await retire.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    await retire.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { deletedAt: new Date() }, { filters: false });

    const answered = answerReconnectCardQuestion(db.em().fork(), question.reconnectCardQuestionKey, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, { accountKey: renamed.accountKey, choice: 'same_card' })
      .then(() => 'answered', (error: unknown) => (error as { status?: number }).status);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await retire.commit();

    expect(await answered).toBe(404);
    expect(await accountOn(renamed)).toBe(old.enableBankingConnectionKey);
  });

  it('does not deadlock with the person leaving the household', async () => {
    const { household, old, question, renamed } = await askedAboutRenamedCard({ asPartner: true });
    const { appuser, tenant } = household;
    const em = db.em().fork();
    em.create(AccountStandbyConnection, { accountId: 'card-old', accountKey: renamed, appuserKey: appuser, enableBankingConnectionKey: old, tenantKey: tenant }, { partial: true });
    await em.flush();
    const waiting = async (count: number) => {
      await expect.poll(async () => (await db.em().getConnection().execute<{ n: number }[]>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"))[0]?.n, { interval: 10, timeout: 10_000 }).toBe(count);
    };

    // Another session has the card's account, so the leave and then the answer stop where each needs it.
    const holder = db.em().fork();
    await holder.begin();
    await holder.findOneOrFail(Account, { accountKey: renamed.accountKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    const left = leaveOrRemoveMember(db.em().fork(), tenant, appuser, HouseholdRole.MEMBER, appuser.appuserKey);
    const leaving = Promise.allSettled([left]);
    await waiting(1);
    const answering = Promise.allSettled([answerReconnectCardQuestion(db.em().fork(), question.reconnectCardQuestionKey, { appuserKey: appuser.appuserKey, tenantKey: tenant.tenantKey }, { accountKey: renamed.accountKey, choice: 'same_card' })]);
    await waiting(2);
    await holder.commit();

    expect((await leaving)[0]).toMatchObject({ status: 'fulfilled' });
    expect((await answering)[0]).toMatchObject({ reason: { status: 404 }, status: 'rejected' });
    expect(await accountOn(renamed)).toBe(old.enableBankingConnectionKey);
  }, 60_000);

  describe('beside a writer that locks two accounts of the connection it leaves, in key order', () => {
    const IBAN = 'PT50000201231234567890154';

    /** `move` takes `later` off a connection that also has `earlier`, whose key is lower, while a writer has that one. */
    async function besideAWriter(tenantKey: number, earlier: number, later: number, move: () => Promise<unknown>) {
      expect(earlier).toBeLessThan(later);
      const writer = db.em().fork();
      await writer.begin();
      await lockAccounts(writer, tenantKey, [earlier]);
      const moving = Promise.allSettled([move()]);
      await expect.poll(async () => (await db.em().getConnection().execute<{ n: number }[]>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"))[0]?.n, { interval: 10, timeout: 10_000 }).toBe(1);
      const wrote = await lockAccounts(writer, tenantKey, [later]).then(() => writer.commit()).then(() => 'committed', async (error: unknown) => { await writer.rollback(); return error; });
      expect([wrote, (await moving)[0]]).toEqual(['committed', expect.objectContaining({ status: 'fulfilled' })]);
    }

    /** An account on `on`, or, without it, one that only a GoCardless requisition served. */
    async function addAccountOn(household: Pick<Household, 'appuser' | 'currency' | 'tenant'>, on: EnableBankingConnection | undefined, accountId: string, accountNumber: string) {
      const em = db.em().fork();
      const institution = await em.findOneOrFail(AccountFinancialInstitution, { id: buildEnableBankingInstitutionRecordId(BANK) });
      const requisition = on ? undefined : em.create(NordigenRequisition, { appuserKey: household.appuser, internalReference: `r-${accountId}-${household.tenant.tenantKey}`, requisitionId: `r-${accountId}-${household.tenant.tenantKey}`, status: NordigenRequisitionStatus.EX, tenantKey: household.tenant }, { partial: true });
      const account = em.create(Account, { accountFinancialInstitutionKey: institution, accountId, accountName: accountId, accountNumber, accountOwnerAppuserKey: household.appuser, balance: 0, closed: false, currencyKey: household.currency, enableBankingConnectionKey: on, isPrivate: false, nordigenRequisitionKey: requisition, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      return account.accountKey;
    }

    it('does not deadlock when an answer moves a card', async () => {
      const { household, old, question, renamed } = await askedAboutRenamedCard({ besideAnother: true });
      const [other] = await db.em().fork().find(Account, { accountId: 'current-old', tenantKey: household.tenant }, { filters: false });
      const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
      await besideAWriter(actor.tenantKey, other!.accountKey, renamed.accountKey, () => answerReconnectCardQuestion(db.em().fork(), question.reconnectCardQuestionKey, actor, { accountKey: renamed.accountKey, choice: 'same_card' }));
      expect(await accountOn(renamed)).not.toBe(old.enableBankingConnectionKey);
    }, 60_000);

    it('does not deadlock when a move from GoCardless takes an account that is on Enable Banking already', async () => {
      const { household, old } = await askedAboutRenamedCard();
      const earlier = await addAccountOn(household, old, 'savings-old', 'PT50000201231234567890999');
      const later = await addAccountOn(household, old, 'current-old', IBAN);
      await addAccountOn(household, undefined, 'legacy', 'PT50000201231234567890888');
      const em = db.em().fork();
      const pending = await connection(em, household, EnableBankingConnectionStatus.CREATED);
      const accessValidUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
      expect(await stageLegacyBankMigration(em, pending, { accessValidUntil, accounts: [{ account_id: { iban: IBAN }, cash_account_type: 'CACC', currency: 'EUR', name: 'Current', uid: 'current-new' }], sessionId: 'session-new' })).toBe(true);
      const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
      await besideAWriter(scope.tenantKey, earlier, later, () => completeLegacyBankMigration(db.em().fork(), scope, pending.enableBankingConnectionKey, [{ action: 'add', candidate: 0 }]));
      const moved = await db.em().fork().findOneOrFail(Account, { accountKey: later }, { filters: false });
      expect(moved.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(pending.enableBankingConnectionKey);
    }, 60_000);

    it('does not deadlock when an offered account is added separately and the person has it already', async () => {
      const { household, old } = await askedAboutRenamedCard();
      const earlier = await addAccountOn(household, old, 'savings-old', 'PT50000201231234567890999');
      const later = await addAccountOn(household, old, 'current-old', IBAN);
      const em = db.em().fork();
      const offered = await connection(em, household, EnableBankingConnectionStatus.LINKED);
      const offer = em.create(ExistingAccountOffer, { accountId: 'current-new', accountKey: getRef(em, Account, earlier), appuserKey: household.appuser, enableBankingConnectionKey: offered, sessionAccount: { account_id: { iban: IBAN }, currency: 'EUR', name: 'Current', uid: 'current-new' }, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
      await besideAWriter(actor.tenantKey, earlier, later, () => decideExistingAccountOffer(db.em().fork(), offer.existingAccountOfferKey, actor, 'add_separate'));
      const moved = await db.em().fork().findOneOrFail(Account, { accountKey: later }, { filters: false });
      expect(moved.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(offered.enableBankingConnectionKey);
    }, 60_000);
  });
});
