import { RequestContext } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner, addShare } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { HouseholdRole } from '@entity/AppuserTenant';
import { ManualTransferRole, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import type { AccountActor } from '@service/account/account-access';

import { pairIncoming } from '../manual-transfer.service';
import { matchWithBankTransaction } from '../transaction-match.service';
import { reconcileTransfers } from '../transfer-matching.service';

import { bankRow, matchWorld } from './match-world';

/*
 * A bank's change of a payment, or matching an entered payment with the bank's copy, can move its
 * amount: the entry added for it on a manual account follows as it does an edit
 * (`paired-entry-follows.http.test.ts`), and its account's balance with it.
 */
describe('the entry added for a transfer and the bank', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  async function world() {
    const base = await matchWorld(db);
    const savings = await addAccount(db.em(), base.household, { appuserCurrencyBalance: 100, balance: 100, name: 'Savings' });
    /** Mark the payment as a transfer to `account`, with its other side added there. Returns the entry. */
    const addEntry = async (paymentKey: number, account: Account = savings, actor: AccountActor = base.actor) => {
      await RequestContext.create(DI.em, () => DI.em.transactional(async (em) => {
        const payment = await em.findOneOrFail(Transaction, { transactionKey: paymentKey }, { filters: false });
        payment.transactionTypeKey = await em.findOneOrFail(TransactionType, { name: 'TRANSFER_OUT' });
        await em.flush();
        await pairIncoming(em, actor, payment, account.accountKey);
      }));
      const { transferCounterpartKey } = await base.row(paymentKey);
      return transferCounterpartKey!.transactionKey;
    };
    const accountNow = (account: Account = savings) => db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    const stored = async (id: string) => { const row = await base.byBankId(id); if (!row) throw new Error('Not stored'); return row.transactionKey; };
    const amounts = async (...keys: number[]) => Promise.all(keys.map(async (key) => (await base.row(key)).settlementAmount));
    return { ...base, accountNow, addEntry, amounts, savings, stored };
  }

  const balances = { appuserCurrencyBalance: 130, balance: 130 };

  it('follows an amount the bank corrects, once, without a person\'s name', async () => {
    const { accountNow, addEntry, amounts, stored, sync } = await world();
    await sync([bankRow('a', -42, -3), bankRow('b', -7, -3, 'Lidl')]);
    const payment = await stored('a');
    const entry = await addEntry(payment);

    for (const _twice of [1, 2]) await sync([bankRow('a', -30, -3), bankRow('b', -7, -3, 'Lidl')]);

    expect(await amounts(payment, entry)).toEqual([-30, 30]);
    expect(await accountNow()).toMatchObject(balances);
    const audits = await db.em().find(TransactionAuditLog, { source: 'paired-entry', transactionKey: { transactionKey: entry } }, { filters: false });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorAppuserKey: null, actorType: TransactionAuditActorType.SYNC, changes: { settlementAmount: { from: 42, to: 30 } } });
  });

  it('keeps the entry of a payment whose amount a person edited, whatever the bank says', async () => {
    const { addEntry, amounts, stored, sync } = await world();
    await sync([bankRow('a', -42, -3)]);
    const payment = await stored('a');
    const entry = await addEntry(payment);
    await db.em().nativeUpdate(Transaction, { transactionKey: payment }, { editedSettlementAmount: -42, uneditedSettlementAmount: -42 }, { filters: false });
    await sync([bankRow('a', -30, -3)]);
    expect(await amounts(payment, entry)).toEqual([-42, 42]);
  });

  it('leaves an entry that was edited, and one on a closed account', async () => {
    const { accountNow, addEntry, amounts, household, stored, sync } = await world();
    const closed = await addAccount(db.em(), household, { appuserCurrencyBalance: 100, balance: 100, name: 'Closed' });
    await sync([bankRow('a', -42, -3), bankRow('b', -50, -3, 'Lidl')]);
    const [one, other] = [await stored('a'), await stored('b')];
    const [edited, shut] = [await addEntry(one), await addEntry(other, closed)];
    await db.em().nativeUpdate(Transaction, { transactionKey: edited }, { editedSettlementAmount: 41, settlementAmount: 41, uneditedSettlementAmount: 42 }, { filters: false });
    await db.em().nativeUpdate(Account, { accountKey: closed.accountKey }, { closed: true }, { filters: false });
    await sync([bankRow('a', -30, -3), bankRow('b', -35, -3, 'Lidl')]);
    expect(await amounts(one, edited, other, shut)).toEqual([-30, 41, -35, 50]);
    expect((await accountNow(closed)).balance).toBe(150);
  });

  it('leaves an entry on an account whose people can no longer see the payment\'s', async () => {
    const { account, accountNow, addEntry, amounts, household, stored, sync } = await world();
    const em = db.em();
    const partner = await addPartner(em, household);
    const theirs = await addAccount(em, household, { appuserCurrencyBalance: 100, balance: 100, isPrivate: true, name: 'Theirs', owner: partner });
    await em.nativeUpdate(Account, { accountKey: account.accountKey }, { isPrivate: true }, { filters: false });
    const share = await addShare(em, household, account, partner, 'write');
    await sync([bankRow('a', -42, -3)]);
    const payment = await stored('a');
    const entry = await addEntry(payment, theirs, { appuserKey: partner.appuserKey, householdRole: HouseholdRole.MEMBER, tenantKey: household.tenant.tenantKey });
    await sync([bankRow('a', -40, -3)]);
    expect(await amounts(payment, entry)).toEqual([-40, 40]);
    share.deletedAt = new Date();
    await em.flush();
    await sync([bankRow('a', -30, -3)]);
    expect(await amounts(payment, entry)).toEqual([-30, 40]);
    expect((await accountNow(theirs)).balance).toBe(140);
  });

  it('leaves the entry, and lets the pair end, when the bank makes the payment money in', async () => {
    const { addEntry, amounts, household, row, stored, sync } = await world();
    await sync([bankRow('a', -42, -3)]);
    const payment = await stored('a');
    const entry = await addEntry(payment);
    await sync([bankRow('a', 42, -3)]);
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'transfer-matching', tenantKey: household.tenant.tenantKey });
    expect(await amounts(payment, entry)).toEqual([42, 42]);
    expect(await row(payment)).toMatchObject({ manualTransferRole: null, transferCounterpartKey: null });
  });

  it('follows a payment matched while pending, and again when it settles at another amount', async () => {
    const { accountNow, actor, addEntry, amounts, enter, row, stored, sync } = await world();
    const payment = await enter(-42, -2);
    const entry = await addEntry(payment);
    await sync([], [bankRow('p', -40, -2)]);

    await matchWithBankTransaction(db.em(), actor, payment, await stored('p'));
    expect((await row(payment)).transactionStatusKey?.name).toBe('PENDING');
    expect(await amounts(payment, entry)).toEqual([-40, 40]);
    expect((await accountNow()).balance).toBe(140);

    await sync([bankRow('p', -30, -2)]);
    expect((await row(payment)).transactionStatusKey?.name).toBe('BOOKED');
    expect(await amounts(payment, entry)).toEqual([-30, 30]);
    expect(await accountNow()).toMatchObject(balances);
  });

  describe('matching an entered payment with the bank\'s copy', () => {
    it('brings the entry to the bank\'s amount, in the member\'s name', async () => {
      const { accountNow, actor, addEntry, amounts, enter, stored, sync } = await world();
      const payment = await enter(-42, -2);
      const entry = await addEntry(payment);
      await sync([bankRow('a', -30, -2)]);
      await matchWithBankTransaction(db.em(), actor, payment, await stored('a'));
      expect(await amounts(payment, entry)).toEqual([-30, 30]);
      expect(await accountNow()).toMatchObject(balances);
      const audit = await db.em().findOneOrFail(TransactionAuditLog, { source: 'paired-entry', transactionKey: { transactionKey: entry } }, { filters: false });
      expect(audit.actorAppuserKey?.appuserKey).toBe(actor.appuserKey);
    });

    it('moves the bank copy\'s entry over as it is', async () => {
      const { actor, addEntry, amounts, enter, row, stored, sync } = await world();
      const payment = await enter(-42, -2);
      await sync([bankRow('a', -30, -2)]);
      const bank = await stored('a');
      const entry = await addEntry(bank);
      await matchWithBankTransaction(db.em(), actor, payment, bank);
      expect(await amounts(payment, entry)).toEqual([-30, 30]);
      expect((await row(entry)).transferCounterpartKey?.transactionKey).toBe(payment);
    });

    /** An entered payment and the bank's copy, each with an entry, the bank's on `other`. */
    async function twoEntries(other?: (base: Awaited<ReturnType<typeof world>>) => Promise<Account>) {
      const base = await world();
      const payment = await base.enter(-42, -2);
      const entry = await base.addEntry(payment);
      await base.sync([bankRow('a', -30, -2)]);
      const bank = await base.stored('a');
      const bankEntry = await base.addEntry(bank, await other?.(base));
      return { ...base, bank, bankEntry, entry, payment };
    }

    it('is refused when both have an entry, and changes nothing', async () => {
      const { accountNow, actor, amounts, bank, bankEntry, entry, payment, row } = await twoEntries();
      await expect(matchWithBankTransaction(db.em(), actor, payment, bank)).rejects.toMatchObject({ code: 'transaction_match_linked', details: { links: 'transfer' } });
      expect(await amounts(payment, entry, bank, bankEntry)).toEqual([-42, 42, -30, 30]);
      expect([(await row(entry)).manualTransferRole, (await row(bankEntry)).manualTransferRole]).toEqual([ManualTransferRole.CREATED, ManualTransferRole.CREATED]);
      expect((await accountNow()).balance).toBe(172);
    });

    it('is not refused for a member who can\'t see one of them, which would tell them of it', async () => {
      const privately = (base: Awaited<ReturnType<typeof world>>) => addAccount(db.em(), base.household, { appuserCurrencyBalance: 0, balance: 0, isPrivate: true, name: 'Private' });
      const { amounts, bank, bankEntry, entry, household, payment, row } = await twoEntries(privately);
      const partner = await addPartner(db.em(), household);
      await matchWithBankTransaction(db.em(), { appuserKey: partner.appuserKey, householdRole: HouseholdRole.MEMBER, tenantKey: household.tenant.tenantKey }, payment, bank);
      expect(await amounts(payment, entry, bankEntry)).toEqual([-30, 30, 30]);
      expect((await row(payment)).transferCounterpartKey?.transactionKey).toBe(entry);
      expect(await row(bankEntry)).toMatchObject({ deletedAt: null, manualTransferRole: null, transferCounterpartKey: null });
    });

    it('is refused for a member who can read both', async () => {
      let hidden: Account | undefined;
      const { bank, household, payment } = await twoEntries(async (base) => (hidden = await addAccount(db.em(), base.household, { balance: 0, isPrivate: true, name: 'Private' })));
      const partner = await addPartner(db.em(), household);
      await addShare(db.em(), household, hidden!, partner);
      await expect(matchWithBankTransaction(db.em(), { appuserKey: partner.appuserKey, householdRole: HouseholdRole.MEMBER, tenantKey: household.tenant.tenantKey }, payment, bank)).rejects.toMatchObject({ code: 'transaction_match_linked' });
    });
  });

  it.each([
    { daysAgo: 2, entries: 'each has', status: 'PENDING' },
    { daysAgo: 2, entries: 'one has', status: 'EXPIRED' },
    { daysAgo: 9, entries: 'each has', status: 'PENDING' },
    { daysAgo: 31, entries: 'each has', status: 'EXPIRED' },
  ])('a sync makes a pending $daysAgo days old, beside its booked twin, $status when $entries an entry', async ({ daysAgo, entries, status }) => {
    const { accountNow, actor, addEntry, enter, household, row, stored, sync } = await world();
    const payment = await enter(-42, -daysAgo);
    const entry = await addEntry(payment);
    await sync([bankRow('b', -42, -daysAgo)]);
    await sync([bankRow('b', -42, -daysAgo)], [bankRow('p', -42, -daysAgo)]);
    await matchWithBankTransaction(db.em(), actor, payment, await stored('p'));
    if (entries === 'each has') await addEntry(await stored('b'), await addAccount(db.em(), household, { appuserCurrencyBalance: 0, balance: 0, name: 'Other' }));

    await sync([bankRow('b', -42, -daysAgo)]);

    expect((await row(payment)).transactionStatusKey?.name).toBe(status);
    // Whatever becomes of the payment, its entry stays, and counts, until a person removes it.
    expect(await row(entry)).toMatchObject({ manualTransferRole: ManualTransferRole.CREATED, settlementAmount: 42 });
    expect((await accountNow()).balance).toBe(142);
  });
});
