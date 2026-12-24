import { RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';

import { transactionCreationService } from '../transaction-creation.service';

const day = (date: number) => new Date(Date.UTC(2026, 8, date));

interface State { household: Household; typeKey: number }

const create = (state: State, date: number, amount: number) => transactionCreationService.createTransaction({
  accountId: state.household.account.accountKey,
  appuserKey: state.household.appuser.appuserKey,
  settlementAmount: amount,
  settlementCurrencyId: state.household.currency.currencyKey,
  transactionDate: day(date),
  transactionMerchantName: 'Cafe',
  transactionTypeId: state.typeKey,
});

function setup(db: ReturnType<typeof useTestDatabase>) {
  const state = {} as State;
  beforeEach(async () => {
    // The root EM, as in the API: only that one gives each `RequestContext` its own fork. The
    // harness's default is a plain fork, which two "requests" would share, transaction and all.
    DI.em = db.orm.em;
    const em = db.em();
    state.household = await seedHousehold(em);
    const type = em.create(TransactionType, { displayName: 'Card payment', name: 'CARD_PAYMENT' }, { partial: true });
    await em.flush();
    state.typeKey = type.transactionTypeKey;
  });
  return {
    /** Type an entry in, as its own request. */
    enter: (date: number, amount: number) => RequestContext.create(DI.em, () => create(state, date, amount)),
    state,
    stored: async () => ({
      account: (await db.em().findOneOrFail(Account, { accountKey: state.household.account.accountKey })).balance,
      rows: (await db.em().find(Transaction, { accountKey: state.household.account, deletedAt: null }, { orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' } })).map((row) => ({ amount: row.settlementAmount ?? 0, balance: row.balance })),
    }),
  };
}

/*
 * An import stores its rows without a running balance and adds the balances when it settles. An
 * entry typed in between must build on the account's known balances, never on 0.
 */
describe('an entry typed while an import has rows still to settle', () => {
  const db = useTestDatabase();
  const { enter, state, stored } = setup(db);

  it.each([
    { entry: 6, imported: 5, known: 1, name: 'just after the imported row' },
    { entry: 2, imported: 1, known: 5, name: 'after the imported row, before the known one' },
    { entry: 1, imported: 2, known: 5, name: 'before every row' },
  ])('keeps the account\'s balance when it falls $name', async ({ entry, imported, known }) => {
    const em = db.em();
    await addTransaction(em, state.household, { amount: -40, appuserCurrencyBalance: 1000, date: day(known), status: 'BOOKED' });
    await addTransaction(em, state.household, { amount: -20, date: day(imported), status: 'BOOKED' });
    await em.nativeUpdate(Account, { accountKey: state.household.account.accountKey }, { balance: 1000 });

    await enter(entry, -10);

    // The import may or may not be counted yet: it settles its own row. Nothing else may move.
    expect([990, 970]).toContain((await stored()).account);
  });
});

/** Two people, or two tabs, adding to one account at once. Needs real concurrent sessions. */
describe.runIf(process.env['TEST_POSTGRES_URL'])('two entries typed at once', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const { enter, stored } = setup(db);

  it('runs each entry on its own unit of work, as two requests do', async () => {
    const [first, second] = await Promise.all([1, 2].map(() => RequestContext.create(DI.em, () => Promise.resolve(DI.em.getUnitOfWork()))));
    expect(first).not.toBe(second);
  });

  it('counts both in the running balances and in the account', async () => {
    await enter(1, -40);
    const opening = (await stored()).account ?? 0;
    // The two may still miss each other in one round, so it is played several times.
    for (let round = 0; round < 6; round++) await Promise.all([enter(2 + 2 * round, -10), enter(3 + 2 * round, -20)]);

    const { account, rows } = await stored();
    let running = opening;
    const chain = rows.slice(1).map((row) => (running += row.amount));
    expect(rows).toHaveLength(13);
    expect(account).toBe(opening - 6 * 30);
    expect(rows.slice(1).map((row) => row.balance)).toEqual(chain);
  });
});
