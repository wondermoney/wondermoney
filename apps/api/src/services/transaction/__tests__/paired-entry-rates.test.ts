import { type EntityManager, LockMode, RequestContext } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner, addShare, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { FxStatus, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { reconvertFx, reconvertFxForOverride } from '@service/currency/fx-reconvert.service';
import logger from '@utils/logger';

import { pairIncoming } from '../manual-transfer.service';
import { transactionCreationService } from '../transaction-creation.service';
import { lockAccounts } from '../transaction-lock';

/*
 * A payment in a foreign currency saved at an estimated rate is worked out again by the rate job, a
 * recalculation or a changed rate. The entry added for it on a manual account follows as it does a bank
 * sync (`paired-entry-bank.test.ts`), with the balances of its account.
 */
describe('the entry added for a transfer and a better exchange rate', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const noon = (date: string) => new Date(`${date}T12:00:00Z`);
  const NOW = noon('2026-07-20');
  const PAID = '2026-07-10';

  async function rate(from: Currency, to: Currency, value: number, date = PAID) {
    const em = db.em();
    em.create(ExchangeRate, { date: new Date(date), fromCurrency: from, rate: value, toCurrency: to }, { partial: true });
    await em.flush();
  }

  /** 50 USD leave Current (EUR) at an estimated 0.80, and the 40 EUR they make are added to Savings. */
  async function world({ savingsFirst = false } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
    const usd = await currencyFor(em, 'USD');
    await rate(usd, household.currency, 0.8, '2026-06-01');
    const open = async (name: string, balance: number, input: Parameters<typeof addAccount>[2] = {}) => {
      const account = await addAccount(em, household, { appuserCurrencyBalance: balance, balance, name, ...input });
      account.openingBalance = balance;
      await em.flush();
      return account;
    };
    const early = savingsFirst ? await open('Savings', 100) : null;
    const current = await open('Current', 1000);
    const savings = early ?? await open('Savings', 100);
    const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const pay = async (account = current, amount = 50, currency = usd) => {
      const { transactionTypeKey } = await db.em().findOneOrFail(TransactionType, { name: 'TRANSFER_OUT' });
      const row = await RequestContext.create(DI.em, () => transactionCreationService.createTransaction({
        accountId: account.accountKey, appuserKey: actor.appuserKey, enteredByHand: true, settlementAmount: amount, settlementCurrencyId: currency.currencyKey, transactionDate: noon(PAID), transactionMerchantName: 'To savings', transactionTypeId: transactionTypeKey,
      }));
      return row.transactionKey;
    };
    const addEntry = async (payment: number, account = savings, received?: number) => {
      await RequestContext.create(DI.em, () => DI.em.transactional(async (tx) => {
        await pairIncoming(tx, actor, await outgoing(payment), account.accountKey, received);
      }));
      return (await row(payment)).transferCounterpartKey!.transactionKey;
    };
    const paid = async (account = savings, received?: number) => { const payment = await pay(); return { entry: await addEntry(payment, account, received), payment }; };
    return { actor, addEntry, current, household, open, paid, pay, savings, usd };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** The payment in the current context, as an edit that pairs it has it. */
  const outgoing = (transactionKey: number) => DI.em.findOneOrFail(Transaction, { transactionKey }, { filters: false, populate: ['accountKey.currencyKey', 'settlementCurrencyKey', 'transactionTypeKey'] });
  const row = (transactionKey: number) => db.em().findOneOrFail(Transaction, { transactionKey }, { filters: false });
  const amounts = async (...keys: number[]) => Promise.all(keys.map(async (key) => (await row(key)).settlementAmount));
  const accountNow = ({ accountKey }: Account) => db.em().findOneOrFail(Account, { accountKey }, { filters: false });
  const balances = async (...accounts: Account[]) => Promise.all(accounts.map(async (account) => (await accountNow(account)).balance));
  const followed = (entry: number) => db.em().find(TransactionAuditLog, { source: 'paired-entry', transactionKey: { transactionKey: entry } }, { filters: false });
  const patch = ({ household }: World, key: number, body: Record<string, unknown>) => http.as(household.appuser).patch(`/v1/account/transaction/${key}`).send(body);
  const nightly = (options: { dryRun?: boolean } = {}) => reconvertFx(db.em(), { now: NOW, ...options });
  /** Everything a run can write. */
  const written = async () => JSON.stringify(await Promise.all(['account', 'transaction', 'transaction_audit_log'].map((table) => db.em().getConnection().execute(`select * from "${table}" order by 1, 2, 3`))));

  const betterRate = ({ household, usd }: World) => rate(usd, household.currency, 0.84);
  const ownRate = async ({ household, usd }: World) => {
    const em = db.em();
    em.create(ExchangeRateOverride, { date: new Date(PAID), fromCurrency: usd, rate: 0.84, tenantKey: household.tenant, toCurrency: household.currency }, { partial: true });
    await em.flush();
  };
  const jobs: { better: (base: World) => Promise<void>; name: string; run: (base: World) => Promise<unknown> }[] = [
    { better: betterRate, name: 'the rate job', run: () => nightly() },
    { better: betterRate, name: 'a recalculation', run: ({ actor, current }) => recalculateAccount(db.em(), current.accountKey, { now: NOW, visibleTo: actor }) },
    { better: ownRate, name: 'a changed rate', run: ({ household }) => reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: household.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW }) },
  ];

  describe.each(jobs)('$name', ({ better, run }) => {
    it('brings it to the payment\'s new amount, without a person\'s name', async () => {
      const base = await world();
      const { current, paid, savings } = base;
      const { entry, payment } = await paid();
      const later = await paid();
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-40, 40], [920, 180]]);

      await better(base);
      await run(base);

      expect(await amounts(payment, entry, later.payment, later.entry)).toEqual([-42, 42, -42, 42]);
      expect(await row(entry)).toMatchObject({ appuserCurrencyBalance: 142, appuserSettlementAmount: 42, balance: 142, editedSettlementAmount: null, settlementBasis: SettlementBasis.STATED, uneditedSettlementAmount: null });
      expect(await row(later.entry)).toMatchObject({ appuserCurrencyBalance: 184, balance: 184 });
      expect(await accountNow(current)).toMatchObject({ appuserCurrencyBalance: 916, balance: 916 });
      expect(await accountNow(savings)).toMatchObject({ appuserCurrencyBalance: 184, balance: 184, openingBalance: 100 });
      const audits = await followed(entry);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ actorAppuserKey: null, actorType: TransactionAuditActorType.SYSTEM, changes: { balance: { from: 140, to: 142 }, settlementAmount: { from: 40, to: 42 } }, eventType: TransactionAuditEventType.SYSTEM_EDIT });

      const before = await written();
      await run(base);
      expect(await written()).toBe(before);
    });

    it('leaves an entry whose own amount was edited', async () => {
      const base = await world();
      const { entry, payment } = await base.paid();
      await patch(base, entry, { updatedAmount: 39 }).expect(200);
      await better(base);
      await run(base);
      expect([await amounts(payment, entry), await balances(base.current, base.savings)]).toEqual([[-42, 39], [958, 139]]);
      expect(await followed(entry)).toHaveLength(0);
    });
  });

  it('follows again when one estimate replaces another', async () => {
    const { current, household, paid, savings, usd } = await world();
    const { entry, payment } = await paid();
    for (const [date, value, expected] of [['2026-06-20', 0.82, 41], [PAID, 0.84, 42]] as const) {
      await rate(usd, household.currency, value, date);
      await nightly();
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-expected, expected], [1000 - expected, 100 + expected]]);
    }
    expect((await row(payment)).fxStatus).toBe(FxStatus.EXACT);
  });

  it.each(['in another currency', 'on a closed account', 'on a deleted account', 'on an account connected to a bank', 'linked as a refund', 'on an account whose people can\'t see the payment\'s'])('leaves an entry %s', async (state) => {
    const { actor, current, household, open, paid, pay, savings, usd } = await world();
    const inDollars = state === 'in another currency';
    const account = inDollars ? await open('Dollars', 100, { currency: usd }) : savings;
    const { entry, payment } = await paid(account, inDollars ? 40 : undefined);
    const em = db.em();
    const find = (transactionKey: number) => em.findOneOrFail(Transaction, { transactionKey }, { filters: false });
    const own = await em.findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    if (state.includes('closed')) own.closed = true;
    if (state.includes('deleted')) own.deletedAt = new Date();
    if (state.includes('bank')) own.nordigenRequisitionKey = em.create(NordigenRequisition, { appuserKey: household.appuser, expiresAt: noon('2027-07-10'), internalReference: 'bank', requisitionId: 'bank', status: NordigenRequisitionStatus.LN, tenantKey: household.tenant }, { partial: true });
    if (state.includes('people')) Object.assign(own, { accountOwnerAppuserKey: await addPartner(em, household), isPrivate: true });
    if (state.includes('people')) await em.nativeUpdate(Account, { accountKey: current.accountKey }, { isPrivate: true }, { filters: false });
    if (state.includes('refund')) em.create(TransactionReimbursement, { amount: 40, expenseTransactionKey: await find(await pay(current, 40, household.currency)), reimbursementTransactionKey: await find(entry), tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await rate(usd, household.currency, 0.84);

    await nightly();
    await recalculateAccount(db.em(), current.accountKey, { now: NOW, visibleTo: actor });

    expect(await amounts(payment, entry)).toEqual([-42, 40]);
    expect(await balances(account)).toEqual([140]);
    expect(await followed(entry)).toHaveLength(0);
  });

  it('leaves the entry of a payment that only now gets an amount in its account\'s currency', async () => {
    const { addEntry, household, open, pay } = await world();
    const gbp = await currencyFor(db.em(), 'GBP');
    const pounds = await open('Pounds', 100, { currency: gbp });
    const payment = await pay();
    const key = { transactionKey: payment };
    await db.em().nativeUpdate(Transaction, key, { appuserSettlementAmount: null, fxStatus: FxStatus.MISSING, originalAmount: null, originalCurrencyKey: null, settlementAmount: -50, settlementBasis: null, settlementCurrencyKey: gbp, settlementExchangeRate: 0 }, { filters: false });
    const entry = await addEntry(payment, pounds, 50);
    await rate(gbp, household.currency, 1.2);
    await nightly();
    expect(await amounts(payment, entry)).toEqual([-60, 50]);
  });

  it.each([true, false])('is right in an account the same run revalues, before or after (Savings first: %s)', async (savingsFirst) => {
    const { addEntry, household, open, pay, usd } = await world();
    const gbp = await currencyFor(db.em(), 'GBP');
    await rate(gbp, usd, 1.2, '2026-06-01');
    await rate(usd, household.currency, 0.9, '2026-07-19');
    const first = await open('First', 1000, { currency: usd });
    const second = await open('Second', 1000, { currency: usd });
    const [from, to] = savingsFirst ? [second, first] : [first, second];
    const payment = await pay(from, 50, gbp);
    const entry = await addEntry(payment, to);
    expect(await amounts(payment, entry)).toEqual([-60, 60]);
    await rate(gbp, usd, 1.3);
    await rate(usd, household.currency, 0.84);

    expect(await nightly()).toMatchObject({ accountsFailed: 0 });

    expect(await amounts(payment, entry)).toEqual([-65, 65]);
    expect(await accountNow(to)).toMatchObject({ appuserCurrencyBalance: 958.5, balance: 1065 });
    expect(await accountNow(from)).toMatchObject({ appuserCurrencyBalance: 841.5, balance: 935 });
    expect(await row(entry)).toMatchObject({ appuserCurrencyBalance: 958.5, appuserSettlementAmount: 54.6, balance: 1065 });
    const before = await written();
    await nightly();
    expect(await written()).toBe(before);
  });

  it('saves the payment and its entry together or not at all', async () => {
    const { current, household, paid, savings, usd } = await world();
    const { entry, payment } = await paid();
    await rate(usd, household.currency, 0.84);
    const connection = db.em().getConnection();
    await connection.execute(`create function refuse_entry() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
    await connection.execute(`create trigger refuse_entry before update on "transaction" for each row when (old.transaction_key = ${entry}) execute function refuse_entry()`);
    try {
      const before = await written();
      expect(await nightly()).toMatchObject({ accountsFailed: 1 });
      await expect(recalculateAccount(db.em(), current.accountKey, { now: NOW })).rejects.toThrow('refused');
      expect(await written()).toBe(before);
    } finally {
      await connection.execute('drop trigger refuse_entry on "transaction"');
      await connection.execute('drop function refuse_entry()');
    }
    await nightly();
    expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-42, 42], [958, 142]]);
  });

  it('is left alone by a dry run', async () => {
    const { household, paid, usd } = await world();
    await paid();
    await rate(usd, household.currency, 0.84);
    const before = await written();
    expect(await nightly({ dryRun: true })).toMatchObject({ transactionsReconverted: 1 });
    expect(await written()).toBe(before);
  });

  it('tells a member who can\'t see its account nothing when they recalculate the payment\'s', async () => {
    const log = vi.spyOn(logger, 'info');
    const recalculated = async (hidden: boolean) => {
      const { addEntry, current, household, open, pay, usd } = await world();
      const partner = await addPartner(db.em(), household);
      await addShare(db.em(), household, current, partner, 'write');
      const secret = await open('Secret', 100, { isPrivate: true });
      const payment = await pay();
      const entry = hidden ? await addEntry(payment, secret) : null;
      await rate(usd, household.currency, 0.84);
      log.mockClear();
      const result = await recalculateAccount(db.em(), current.accountKey, { now: NOW, visibleTo: { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey } });
      const { accountKey, ...rest } = result!;
      expect(accountKey).toBe(current.accountKey);
      return { entry, logged: log.mock.calls.length, rest, secret };
    };
    const plain = await recalculated(false);
    await db.em().nativeDelete(ExchangeRate, {});
    const paired = await recalculated(true);
    log.mockRestore();

    expect(paired.rest).toEqual(plain.rest);
    expect(paired.logged).toBe(plain.logged);
    expect(await amounts(paired.entry!)).toEqual([42]);
    expect(await balances(paired.secret)).toEqual([142]);
    // Nor does the entry's history say who it was.
    expect(await followed(paired.entry!)).toMatchObject([{ actorAppuserKey: null }]);
  });

  describe.skipIf(!process.env['TEST_POSTGRES_URL'])('beside other writers', () => {
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    async function waiting(count: number) {
      for (let attempt = 0; attempt < 1000; attempt += 1) {
        const [found] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
        if ((found?.waiting ?? 0) >= count) return;
        await pause(10);
      }
      throw new Error(`Fewer than ${count} sessions waited for a lock`);
    }

    /**
     * Starts the sessions one after the other behind a transaction that holds `accounts`, which then does
     * `last` and lets go. They start outside that transaction, whose context they would otherwise share.
     */
    async function behind<T>(accounts: Account[], sessions: (() => Promise<T>)[], last?: (tx: EntityManager) => Promise<unknown>): Promise<T[]> {
      const held = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const holder = RequestContext.create(DI.em, () => DI.em.transactional(async (tx) => {
        for (const { accountKey } of accounts) await tx.findOneOrFail(Account, { accountKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
        held.resolve(undefined);
        await release.promise;
        await last?.(tx);
      }));
      await held.promise;
      const running: Promise<T>[] = [];
      try {
        for (const session of sessions) {
          running.push(session());
          running.at(-1)?.catch(() => undefined);
          await waiting(running.length);
        }
      } finally {
        release.resolve(undefined);
        await holder;
      }
      return Promise.all(running);
    }

    const orders = [true, false].flatMap((savingsFirst) => (['current', 'savings'] as const).flatMap((held) => [true, false].map((jobFirst) => ({ held, jobFirst, savingsFirst }))));

    it.each(orders)('an edit of the payment: $held held, job first $jobFirst, Savings the lower key $savingsFirst', async ({ held, jobFirst, savingsFirst }) => {
      const base = await world({ savingsFirst });
      const { current, household, paid, savings, usd } = base;
      const { entry, payment } = await paid();
      await rate(usd, household.currency, 0.84);
      const edit = async () => (await patch(base, payment, { updatedAmount: -30 })).status;
      const job = async () => (await nightly()).accountsFailed;
      const answers = await behind([base[held]], jobFirst ? [job, edit] : [edit, job]);
      expect(answers).toEqual(jobFirst ? [0, 200] : [200, 0]);
      // What the person typed stands, whichever came first, on both sides.
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-30, 30], [970, 130]]);
    });

    it.each([true, false])('an edit of the entry (job first: %s)', async (jobFirst) => {
      const base = await world({ savingsFirst: true });
      const { current, household, paid, savings, usd } = base;
      const { entry, payment } = await paid();
      await rate(usd, household.currency, 0.84);
      const edit = async () => (await patch(base, entry, { updatedAmount: 39 })).status;
      const job = async () => (await recalculateAccount(db.em(), current.accountKey, { now: NOW }))?.amountsReconverted;
      expect(await behind([savings], jobFirst ? [job, edit] : [edit, job])).toEqual(jobFirst ? [1, 200] : [200, 1]);
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-42, 39], [958, 139]]);
      expect(await followed(entry)).toHaveLength(jobFirst ? 1 : 0);
    });

    it.each([true, false])('a transfer linked while it waits for the account (Savings the lower key: %s)', async (savingsFirst) => {
      const { actor, current, household, pay, savings, usd } = await world({ savingsFirst });
      const payment = await pay();
      await rate(usd, household.currency, 0.84);
      const pair = async (tx: EntityManager) => pairIncoming(tx, actor, await outgoing(payment), savings.accountKey);
      const [result] = await behind([current], [() => nightly()], pair);
      expect(result).toMatchObject({ accountsFailed: 0 });
      const entry = (await row(payment)).transferCounterpartKey!.transactionKey;
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-42, 42], [958, 142]]);
    });

    it('a transfer linked while it waits, and a writer that holds the lower account and wants both', async () => {
      const { actor, current, household, pay, savings, usd } = await world({ savingsFirst: true });
      const payment = await pay();
      await rate(usd, household.currency, 0.84);
      const both = async () => {
        const em = db.em();
        await em.begin();
        await lockAccounts(em, actor.tenantKey, [savings.accountKey]);
        // The job has met the new pair, and wants this account too.
        await waiting(1);
        await lockAccounts(em, actor.tenantKey, [current.accountKey]);
        await em.commit();
        return 0;
      };
      const pair = async (tx: EntityManager) => pairIncoming(tx, actor, await outgoing(payment), savings.accountKey);
      expect(await behind([savings, current], [async () => (await nightly()).accountsFailed, both], pair)).toEqual([0, 0]);
      const entry = (await row(payment)).transferCounterpartKey!.transactionKey;
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-42, 42], [958, 142]]);
    });

    it('a transfer unlinked while it waits for the account', async () => {
      const { current, household, paid, savings, usd } = await world();
      const { entry, payment } = await paid();
      await rate(usd, household.currency, 0.84);
      const unlink = (tx: EntityManager) => tx.nativeUpdate(Transaction, { transactionKey: { $in: [payment, entry] } }, { manualTransferRole: null, transferCounterpartKey: null }, { filters: false });
      expect(await behind([current], [() => nightly()], unlink)).toMatchObject([{ accountsFailed: 0 }]);
      expect([await amounts(payment, entry), await balances(current, savings)]).toEqual([[-42, 40], [958, 140]]);
    });

    it('runs on both accounts of transfers in both directions', { timeout: 60_000 }, async () => {
      const { addEntry, current, household, pay, savings, usd } = await world();
      const pairs: { entry: number; payment: number }[] = [];
      for (const [from, to] of [[current, savings], [savings, current], [current, savings]] as const) {
        const payment = await pay(from);
        pairs.push({ entry: await addEntry(payment, to), payment });
      }
      await rate(usd, household.currency, 0.84);
      const recalculate = ({ accountKey }: Account) => recalculateAccount(db.em(), accountKey, { now: NOW });
      const [one, two] = await Promise.all([nightly(), nightly(), recalculate(current), recalculate(savings)]);
      expect([one.accountsFailed, two.accountsFailed]).toEqual([0, 0]);
      for (const { entry, payment } of pairs) expect([await amounts(payment, entry), await followed(entry)]).toMatchObject([[-42, 42], [{}]]);
      expect(await balances(current, savings)).toEqual([958, 142]);
    });

    it('holds no account beyond those of the entries that may follow', async () => {
      const { addEntry, current, household, open, pay, savings, usd } = await world();
      const other = await open('Other', 100);
      await addEntry(await pay());
      // Its amount is known, so nothing works it out again.
      await addEntry(await pay(current, 10, household.currency), other);
      // Another household's row is no entry of ours, whatever is stored on it.
      const neighbour = await seedHousehold(db.em());
      const payment = await pay();
      const theirs = await addEntry(payment, other);
      await db.em().nativeUpdate(Transaction, { transactionKey: theirs }, { accountKey: neighbour.account, tenantKey: neighbour.tenant }, { filters: false });
      await rate(usd, household.currency, 0.84);

      const holder = db.em();
      await holder.begin();
      await lockAccounts(holder, household.tenant.tenantKey, [other.accountKey]);
      await lockAccounts(holder, neighbour.tenant.tenantKey, [neighbour.account.accountKey]);
      try {
        expect(await recalculateAccount(db.em(), current.accountKey, { now: NOW })).toMatchObject({ amountsReconverted: 2 });
      } finally {
        await holder.rollback();
      }

      expect(await amounts(payment, theirs)).toEqual([-42, 40]);
      expect(await balances(savings, neighbour.account)).toEqual([142, 1000]);
    });
  });
});
