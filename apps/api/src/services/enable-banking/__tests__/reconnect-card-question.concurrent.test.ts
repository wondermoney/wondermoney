import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { getRef } from '@utils/em-helpers';
import { buildEnableBankingInstitutionRecordId } from '@utils/enable-banking-institution-id';

import { createInitialEnableBankingAccounts } from '../enable-banking-initial-accounts.service';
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

  async function connection(em: EntityManager, household: Household, status: EnableBankingConnectionStatus, reconnects?: EnableBankingConnection) {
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
  async function askedAboutRenamedCard() {
    const em = db.em().fork();
    const household = await seedHousehold(em);
    const creditCard = await em.findOne(AccountType, { description: 'CREDIT_CARD' }) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    const institutionId = buildEnableBankingInstitutionRecordId(BANK);
    const institution = await em.findOne(AccountFinancialInstitution, { id: institutionId })
      ?? em.create(AccountFinancialInstitution, { displayName: BANK.name, id: institutionId, name: BANK.name, provider: AccountFinancialInstitutionProvider.ENABLE_BANKING }, { partial: true });
    const old = await connection(em, household, EnableBankingConnectionStatus.EXPIRED);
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
});
