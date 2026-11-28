import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { type TestDatabase, useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Appuser } from '@entity/Appuser';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential, EnableBankingCredentialStatus } from '@entity/EnableBankingCredential';
import { purgeRetiredEnableBankingKeys } from '@service/privacy/retention-purge.service';

import { deleteWonderMoneyAccount } from '../account-deletion.service';

/*
 * Deleting an account retires the person's Enable Banking keys at once, as removing a key does: a
 * pending one is deleted, an activated one is kept encrypted, and the daily retention purge deletes
 * it 30 days after the deletion. This holds for a member of a household that goes on, whose
 * anonymised record stays with the household; the other members' keys are not touched.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

describe('deleting an account retires that person\'s Enable Banking keys', () => {
  const db = useTestDatabase();
  const deletedAt = new Date('2026-10-01T12:00:00Z');
  const daysAfter = (days: number) => new Date(deletedAt.getTime() + days * DAY_MS);

  async function key(appuser: Appuser, status: EnableBankingCredentialStatus = EnableBankingCredentialStatus.ACTIVE) {
    const em = db.em();
    const row = em.create(EnableBankingCredential, {
      applicationId: status === EnableBankingCredentialStatus.PENDING ? null : randomUUID(),
      appuserKey: appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', status,
    }, { partial: true });
    await em.flush();
    return row;
  }

  async function connectedWith(household: Household, member: Appuser, credential: EnableBankingCredential) {
    const em = db.em();
    const id = randomUUID();
    const bankConnection = em.create(BankConnection, { appuserKey: member, externalId: id, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    em.create(EnableBankingConnection, {
      appuserKey: member, aspspCountry: 'PT', aspspName: 'Example Bank', bankConnectionKey: bankConnection, enableBankingCredentialKey: credential,
      sessionId: id, state: id, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
  }

  async function deleteAccountOf(database: TestDatabase, member: Appuser) {
    const appuser = await database.em().findOneOrFail(Appuser, { appuserKey: member.appuserKey });
    await deleteWonderMoneyAccount(appuser, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, now: deletedAt, sentry: { captureException: vi.fn() } });
  }

  const keys = async () => new Map((await db.em().fork().find(EnableBankingCredential, {}, { filters: false })).map((row) => [row.enableBankingCredentialKey, row]));

  it('retires a member\'s keys at once and the purge deletes them 30 days on, while the household and the other keys stay', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const memberKey = await key(member);
    const memberPending = await key(member, EnableBankingCredentialStatus.PENDING);
    await connectedWith(household, member, memberKey);
    const ownerKey = await key(household.appuser);
    await connectedWith(household, household.appuser, ownerKey);

    await deleteAccountOf(db, member);

    const afterDeletion = await keys();
    expect(afterDeletion.get(memberKey.enableBankingCredentialKey)?.deletedAt).toEqual(deletedAt);
    expect(afterDeletion.has(memberPending.enableBankingCredentialKey)).toBe(false);
    expect(afterDeletion.get(ownerKey.enableBankingCredentialKey)?.deletedAt ?? null).toBeNull();

    await purgeRetiredEnableBankingKeys(db.em(), daysAfter(29));
    expect((await keys()).has(memberKey.enableBankingCredentialKey)).toBe(true);

    await purgeRetiredEnableBankingKeys(db.em(), daysAfter(31));
    const later = await keys();
    expect(later.has(memberKey.enableBankingCredentialKey)).toBe(false);
    expect(later.get(ownerKey.enableBankingCredentialKey)?.deletedAt ?? null).toBeNull();
  });
});
