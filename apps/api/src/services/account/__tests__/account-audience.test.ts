import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { loadAccountAudiences } from '@service/account/account-access';
import { reconcileTransfers } from '@service/transaction/transfer-matching.service';

/*
 * An account's audience is who can see it: everyone for a shared account, else its owner and the
 * members it is shared with. A link between two accounts (a transfer pair, a reimbursement) counts
 * only when both have the same audience. A member who left sees nothing, so the share they keep
 * (for when they rejoin) is not part of the audience meanwhile.
 */
describe('account audience', () => {
  const db = useTestDatabase();

  async function leave(em: EntityManager, household: Household, member: Appuser): Promise<void> {
    const membership = await em.findOneOrFail(AppuserTenant, { appuserKey: { appuserKey: member.appuserKey }, tenantKey: { tenantKey: household.tenant.tenantKey } });
    membership.recordActive = false;
    await em.flush();
  }

  it("counts a member's share while they are in the household, and not after they leave", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const formerlyShared = await addAccount(em, household, { isPrivate: true, name: 'Formerly shared' });
    const ownPrivate = await addAccount(em, household, { isPrivate: true, name: 'Own private' });
    await addShare(em, household, formerlyShared, partner);

    const before = await loadAccountAudiences(db.em(), [formerlyShared.accountKey, ownPrivate.accountKey]);
    expect(before.get(formerlyShared.accountKey)).toBe([household.appuser.appuserKey, partner.appuserKey].sort((a, b) => a - b).join(','));

    await leave(em, household, partner);

    const after = await loadAccountAudiences(db.em(), [formerlyShared.accountKey, ownPrivate.accountKey]);
    expect(after.get(formerlyShared.accountKey)).toBe(String(household.appuser.appuserKey));
    expect(after.get(formerlyShared.accountKey)).toBe(after.get(ownPrivate.accountKey));
  });

  it('leaves out the owner of a private account once they leave, counting the active members it is shared with', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const partnersAccount = await addAccount(em, household, { isPrivate: true, name: "Partner's, shared with the owner", owner: partner });
    const ownPrivate = await addAccount(em, household, { isPrivate: true, name: 'Own private' });
    await addShare(em, household, partnersAccount, household.appuser);

    await leave(em, household, partner);

    const audiences = await loadAccountAudiences(db.em(), [partnersAccount.accountKey, ownPrivate.accountKey]);
    expect(audiences.get(partnersAccount.accountKey)).toBe(String(household.appuser.appuserKey));
    expect(audiences.get(partnersAccount.accountKey)).toBe(audiences.get(ownPrivate.accountKey));
  });

  it("counts a share by its holder's membership of the account's household, not of another one", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const other = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const shared = await addAccount(em, household, { isPrivate: true, name: 'Shared with the partner' });
    await addShare(em, household, shared, partner);
    // The partner left this household and is now active in another one.
    await leave(em, household, partner);
    em.create(AppuserTenant, { appuserKey: partner, recordActive: true, tenantKey: other.tenant }, { partial: true });
    await em.flush();

    const audiences = await loadAccountAudiences(db.em(), [shared.accountKey]);

    expect(audiences.get(shared.accountKey)).toBe(String(household.appuser.appuserKey));
  });

  it('pairs a transfer between a private account a former member was shared on and another private account of its owner', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    const payment = await type('PAYMENT');
    const deposit = await type('DEPOSIT');
    await type('TRANSFER_IN');
    await type('TRANSFER_OUT');
    await em.flush();
    const partner = await addPartner(em, household);
    const formerlyShared = await addAccount(em, household, { isPrivate: true, name: 'Formerly shared' });
    const ownPrivate = await addAccount(em, household, { isPrivate: true, name: 'Own private' });
    await addShare(em, household, formerlyShared, partner);
    await leave(em, household, partner);
    const out = await addTransaction(em, household, { account: formerlyShared, amount: -100, date: new Date('2026-07-03T00:00:00Z'), enableBankingTransactionId: 'eb-out', status: 'BOOKED', type: payment });
    const into = await addTransaction(em, household, { account: ownPrivate, amount: 100, date: new Date('2026-07-03T00:00:00Z'), enableBankingTransactionId: 'eb-in', status: 'BOOKED', type: deposit });

    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'test', tenantKey: household.tenant.tenantKey });

    const stored = await db.em().find(Transaction, { transactionKey: { $in: [out.transactionKey, into.transactionKey] } }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
    expect(stored.map((row) => [row.transactionTypeKey?.name, row.transferCounterpartKey?.transactionKey])).toEqual([
      ['TRANSFER_OUT', into.transactionKey],
      ['TRANSFER_IN', out.transactionKey],
    ]);
  });
});
