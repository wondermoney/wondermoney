import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Goal } from '@entity/Goal';
import { ManualTransferRole, Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';
import { bankRow, matchWorld } from '@service/transaction/__tests__/match-world';
import { lockAccounts } from '@service/transaction/transaction-lock';
import { getRef } from '@utils/em-helpers';

/*
 * An entered payment and the bank's copy of it can each be a transfer with an entry added on a manual
 * account. Matched, they are one payment with one link: the one the member matching them sees stays.
 */
describe('a transfer matched with the bank\'s copy', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  const patch = (user: Appuser, key: number, body: Record<string, unknown>) => http.as(user).patch(`/v1/account/transaction/${key}`).send(body);
  const linkOf = async (key: number) => (await db.em().getConnection().execute<{ destination: null | number; partner: null | number; role: null | string }[]>(
    'select transfer_counterpart_key as partner, manual_transfer_role as role, transfer_destination_account_key as destination from "transaction" where transaction_key = ?', [key]))[0];
  /** Mark the payment as a transfer whose other side is added to `account`. Returns the entry. */
  const addEntry = async (user: Appuser, payment: number, account: Account) => {
    await patch(user, payment, { transactionType: 'TRANSFER_OUT', transferDestination: { key: account.accountKey, type: 'account' }, transferIncoming: {} }).expect(200);
    return (await linkOf(payment))?.partner ?? 0;
  };
  const stored = (key: number) => db.em().findOneOrFail(Transaction, { transactionKey: key }, { filters: false, populate: ['transactionTypeKey'] });
  const balanceOf = async ({ accountKey }: Account) => (await db.em().findOneOrFail(Account, { accountKey }, { filters: false })).balance;
  const historyOf = async (user: Appuser, key: number) => {
    const { body } = await http.as(user).get(`/v1/account/transaction/${key}/history`).expect(200);
    return (body as { history: { actorAppuserKey: null | { appuserKey: number }; changes: Record<string, { from: unknown; to: unknown }>; eventType: string; source: string }[] }).history;
  };
  const match = (user: Appuser, payment: number, bank: number) => http.as(user).post(`/v1/account/transaction/${payment}/match`).send({ bankTransactionId: bank });

  /** The owner enters a payment of `amount`, the bank sends it as 30, and the partner will match the two. */
  async function world(amount = -42) {
    const base = await matchWorld(db);
    const owner = base.household.appuser;
    const partner = await addPartner(db.em(), base.household);
    const own = await addAccount(db.em(), base.household, { appuserCurrencyBalance: 100, balance: 100, isPrivate: true, name: 'Own' });
    const shared = await addAccount(db.em(), base.household, { appuserCurrencyBalance: 100, balance: 100, name: 'Shared' });
    const payment = await base.enter(amount, -2);
    await base.sync([bankRow('a', -30, -2)]);
    const bank = (await base.byBankId('a'))?.transactionKey ?? 0;
    const amounts = async (...keys: number[]) => Promise.all(keys.map(async (key) => (await stored(key)).settlementAmount));
    return { ...base, amounts, bank, own, owner, partner, payment, shared };
  }

  /** The other side on the owner's own account: added for the transfer, or a deposit that was there. */
  const OTHER_SIDES = ['an added entry', 'a deposit that was there'] as const;
  type OtherSide = (typeof OTHER_SIDES)[number];

  /** The entered payment's other side is on the owner's own account, the bank copy's on the shared one. */
  async function twoEntries(amount?: number, side: OtherSide = 'an added entry') {
    const base = await world(amount);
    if (side !== 'an added entry') await base.enter(42, -2, { accountId: base.own.accountKey });
    const ownEntry = await addEntry(base.owner, base.payment, base.own);
    const sharedEntry = await addEntry(base.partner, base.bank, base.shared);
    return { ...base, ownEntry, sharedEntry };
  }

  /** Only the entered payment has an entry, on the owner's own account. */
  async function oneEntry() {
    const base = await world();
    return { ...base, ownEntry: await addEntry(base.owner, base.payment, base.own) };
  }

  it.each(OTHER_SIDES)('keeps the link the member sees, with its destination, over %s', async (side) => {
    const { bank, partner, payment, shared, sharedEntry } = await twoEntries(-42, side);
    await match(partner, payment, bank).expect(200);
    expect(await linkOf(payment)).toEqual({ destination: shared.accountKey, partner: sharedEntry, role: 'outgoing' });
    expect(await linkOf(sharedEntry)).toMatchObject({ partner: payment, role: 'created' });
    expect([(await stored(payment)).settlementAmount, (await stored(sharedEntry)).settlementAmount, await balanceOf(shared)]).toEqual([-30, 30, 130]);
  });

  it.each([
    { role: 'created', side: 'an added entry', type: 'TRANSFER_IN' },
    { role: 'matched', side: 'a deposit that was there', type: 'DEPOSIT' },
  ] as const)('leaves $side its amount and account balance, as a $type, and says in its history that the link ended', async ({ role, side, type }) => {
    const { account, bank, own, ownEntry, owner, partner, payment } = await twoEntries(-42, side);
    expect(await linkOf(ownEntry)).toMatchObject({ partner: payment, role });
    const before = await stored(ownEntry);
    // Its owner no longer sees the payment's account either.
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { accountOwnerAppuserKey: partner, isPrivate: true }, { filters: false });

    await match(partner, payment, bank).expect(200);

    expect(await linkOf(ownEntry)).toMatchObject({ partner: null, role: null });
    const after = await stored(ownEntry);
    for (const field of ['appuserCurrencyBalance', 'appuserSettlementAmount', 'balance', 'deletedAt', 'settlementAmount', 'transactionDate'] as const) expect(after[field]).toEqual(before[field]);
    expect([after.settlementAmount, after.transactionTypeKey?.name, await balanceOf(own)]).toEqual([42, type, 142]);
    const history = await historyOf(owner, ownEntry);
    const ended = history.find((entry) => entry.source === 'paired-entry');
    expect(ended).toMatchObject({ actorAppuserKey: { appuserKey: partner.appuserKey }, changes: { transferCounterpartKey: { from: null, to: null } }, eventType: 'user_edit', source: 'paired-entry' });
    expect(Object.keys(ended?.changes ?? {})).toEqual(['transferCounterpartKey']);
    expect(history.filter((entry) => entry.changes['transactionTypeKey']?.from === 'TRANSFER_IN').map((entry) => entry.changes['transactionTypeKey']?.to)).toEqual(type === 'DEPOSIT' ? ['DEPOSIT'] : []);
    expect(JSON.stringify(history)).not.toContain('Synced');
  });

  it('keeps the entry the member sees as it is, at the amount the payment had', async () => {
    const { amounts, bank, partner, payment, shared, sharedEntry } = await twoEntries(-20);
    // Edited down to what was entered by hand: it must not be taken for that payment's entry.
    await patch(partner, sharedEntry, { updatedAmount: 20 }).expect(200);
    await match(partner, payment, bank).expect(200);
    expect([await amounts(payment, sharedEntry), await balanceOf(shared)]).toEqual([[-30, 20], 120]);
  });

  it.each([
    { bankSide: 'own', enteredSide: 'own', sees: 'neither' },
    { bankSide: 'own', enteredSide: 'shared', sees: 'only the entered payment\'s' },
  ] as const)('keeps the entered payment\'s entry for a member who sees $sees', async ({ bankSide, enteredSide }) => {
    const base = await world();
    const { amounts, bank, household, owner, partner, payment } = base;
    const second = await addAccount(db.em(), household, { appuserCurrencyBalance: 100, balance: 100, isPrivate: true, name: 'Second' });
    const entry = await addEntry(owner, payment, base[enteredSide]);
    const bankEntry = await addEntry(owner, bank, bankSide === enteredSide ? second : base[bankSide]);
    await match(partner, payment, bank).expect(200);
    expect(await linkOf(payment)).toMatchObject({ destination: base[enteredSide].accountKey, partner: entry, role: 'outgoing' });
    expect([(await linkOf(entry))?.partner, (await linkOf(bankEntry))?.partner]).toEqual([payment, null]);
    expect(await amounts(payment, entry, bankEntry)).toEqual([-30, 30, 30]);
  });

  it('is refused for a member who sees both, and changes nothing', async () => {
    const { bank, ownEntry, owner, payment, sharedEntry } = await twoEntries();
    const { body } = await match(owner, payment, bank).expect(409);
    expect(body).toMatchObject({ code: 'transaction_match_linked', details: { links: 'transfer' } });
    expect([(await linkOf(payment))?.partner, (await linkOf(bank))?.partner]).toEqual([ownEntry, sharedEntry]);
  });

  it('takes the destination the member gave the bank\'s copy, which ends the link to another', async () => {
    const { bank, own, ownEntry, partner, payment, shared } = await oneEntry();
    await patch(partner, bank, { transactionType: 'TRANSFER_OUT', transferDestination: { key: shared.accountKey, type: 'account' } }).expect(200);
    await match(partner, payment, bank).expect(200);
    expect(await linkOf(payment)).toEqual({ destination: shared.accountKey, partner: null, role: null });
    expect(await linkOf(ownEntry)).toMatchObject({ partner: null, role: null });
    expect([(await stored(ownEntry)).settlementAmount, await balanceOf(own)]).toEqual([42, 142]);
  });

  it('takes a goal the member gave the bank\'s copy as its destination', async () => {
    const { bank, household, ownEntry, partner, payment } = await oneEntry();
    const em = db.em();
    const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey: household.currency, name: 'House deposit', targetAmount: 20000, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await patch(partner, bank, { transactionType: 'TRANSFER_OUT', transferDestination: { key: goal.goalKey, type: 'goal' } }).expect(200);
    await match(partner, payment, bank).expect(200);
    expect((await stored(payment)).transferDestinationGoalKey?.goalKey).toBe(goal.goalKey);
    expect([await linkOf(payment), (await linkOf(ownEntry))?.partner]).toEqual([{ destination: null, partner: null, role: null }, null]);
  });

  it('keeps its own link and destination when the bank\'s copy says nothing of another side', async () => {
    const { bank, own, ownEntry, partner, payment } = await oneEntry();
    await match(partner, payment, bank).expect(200);
    expect(await linkOf(payment)).toEqual({ destination: own.accountKey, partner: ownEntry, role: 'outgoing' });
  });

  it.each([...OTHER_SIDES, 'only a destination'].flatMap((entered) => ['an added entry', 'a row found by matching', 'only a destination'].map((bankSide) => ({ bankSide, entered }))))('reads like a match of a payment with no other side: $entered here, $bankSide on the bank\'s copy', async ({ bankSide, entered }) => {
    /** What the partner is answered and can read afterwards, with the keys and times of this household taken out. */
    async function seen(withOtherSide: boolean) {
      const { account, bank, enter, own, owner, partner, payment, shared } = await world();
      const destination = ({ accountKey }: Account) => ({ transactionType: 'TRANSFER_OUT', transferDestination: { key: accountKey, type: 'account' } });
      if (!withOtherSide) await patch(owner, payment, { transactionType: 'TRANSFER_OUT' }).expect(200);
      else if (entered === 'only a destination') await patch(owner, payment, destination(own)).expect(200);
      else {
        if (entered !== 'an added entry') await enter(42, -2, { accountId: own.accountKey });
        await addEntry(owner, payment, own);
      }
      let sharedEntry: null | number = null;
      if (bankSide === 'an added entry') sharedEntry = await addEntry(partner, bank, shared);
      else if (bankSide === 'only a destination') await patch(partner, bank, destination(shared)).expect(200);
      else {
        sharedEntry = await enter(30, -2, { accountId: shared.accountKey, type: 'TRANSFER_IN' });
        await patch(partner, bank, { transactionType: 'TRANSFER_OUT' }).expect(200);
      }
      const { body, status } = await match(partner, payment, bank);
      expect((await linkOf(payment))?.partner).toBe(sharedEntry);

      const lists = await Promise.all([`?accountKey=${account.accountKey}`, `?accountKey=${shared.accountKey}`, ''].map(async (query) => (await http.as(partner).get(`/v1/account/transaction${query}`).expect(200)).body as unknown));
      const accounts = (await http.as(partner).get('/v1/account').expect(200)).body as unknown;
      const [paymentHistory, entryHistory] = [await historyOf(partner, payment), sharedEntry === null ? [] : await historyOf(partner, sharedEntry)];
      const names = new Map([[bank, 'bank'], [payment, 'payment'], [sharedEntry ?? 0, 'entry']]);
      const plain = (value: unknown, name = ''): unknown => {
        if (Array.isArray(value)) return value.map((item) => plain(item, name));
        if (typeof value === 'number' && /(?:Key|Id|^key)$/u.test(name)) return (/transaction(?:Key|Id)$|CounterpartKey$/iu.test(name) && names.get(value)) || 'key';
        if (/(?:At|accountId)$/u.test(name) && value !== null) return 'varies';
        if (name === 'transactionDate' && typeof value === 'string') return value.slice(0, 10);
        if (typeof value !== 'object' || value === null) return value;
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item, key === 'from' || key === 'to' ? name : key)]));
      };
      // What was done to the payment before the match is not the match's to say.
      return plain({ accounts, answer: { body, status }, entryHistory, lists, paymentHistory: paymentHistory.filter((entry) => entry.source === 'transaction-match') });
    }
    const withOtherSide = await seen(true);
    expect(withOtherSide).toEqual(await seen(false));
    expect(withOtherSide).toMatchObject({ answer: { status: 200 }, paymentHistory: [{ source: 'transaction-match' }] });
    expect(JSON.stringify(withOtherSide).includes('"transferDestination":{"key":"key","name":"Shared"')).toBe(bankSide !== 'a row found by matching');
  });

  describe.skipIf(!process.env['TEST_POSTGRES_URL'])('beside edits of the row whose link ends', () => {
    it.each(OTHER_SIDES)('takes turns with them, for %s', async (side) => {
      for (let round = 0; round < 3; round += 1) {
        const { amounts, bank, own, ownEntry, owner, partner, payment, sharedEntry } = await twoEntries(-42, side);
        const answers = await Promise.all([match(partner, payment, bank), patch(owner, ownEntry, { updatedAmount: 41 }), patch(owner, ownEntry, { transactionType: 'DEPOSIT' })]);
        expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
        expect([await amounts(payment, sharedEntry, ownEntry), await balanceOf(own), (await linkOf(payment))?.partner]).toEqual([[-30, 30, 41], 141, sharedEntry]);
      }
    });

    it.each(OTHER_SIDES)('waits for a change on its account, and starts over when that linked another row, for %s', async (side) => {
      const { actor, bank, enter, own, ownEntry, owner, partner, payment, sharedEntry } = await twoEntries(-42, side);
      const another = await enter(42, -2, { accountId: own.accountKey, type: 'TRANSFER_IN' });
      const waiting = async () => (await db.em().getConnection().execute<{ waiting: boolean }[]>("select exists (select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock') as waiting"))[0]?.waiting;
      // The match starts outside the change's context: it would join its database transaction.
      const [locked, matching] = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
      const change = db.em().transactional(async (tx) => {
        await lockAccounts(tx, actor.tenantKey, [own.accountKey]);
        locked.resolve(undefined);
        await matching.promise;
        await tx.nativeUpdate(Transaction, { transactionKey: { $in: [ownEntry, payment] } }, { manualTransferRole: null, transferCounterpartKey: null }, { filters: false });
        await tx.nativeUpdate(Transaction, { transactionKey: payment }, { manualTransferRole: ManualTransferRole.OUTGOING, transferCounterpartKey: getRef(tx, Transaction, another) }, { filters: false });
        await tx.nativeUpdate(Transaction, { transactionKey: another }, { manualTransferRole: ManualTransferRole.CREATED, transferCounterpartKey: getRef(tx, Transaction, payment) }, { filters: false });
      });
      await locked.promise;
      const answer = match(partner, payment, bank).then(({ status }) => status);
      await vi.waitFor(async () => { expect(await waiting()).toBe(true); }, { timeout: 5000 }).finally(() => { matching.resolve(undefined); });
      await change;
      expect(await answer).toBe(200);
      expect((await linkOf(payment))?.partner).toBe(sharedEntry);
      expect((await linkOf(another))?.partner).toBeNull();
      const ended = await Promise.all([ownEntry, another].map(async (key) => (await historyOf(owner, key)).filter((entry) => entry.source === 'paired-entry').length));
      expect(ended).toEqual([0, 1]);
    });
  });
});
