import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Transaction } from '@entity/Transaction';
import { addExpenseGroupMember, createExpenseGroup, deleteExpenseGroup, recordGroupSettlement, removeExpenseGroupMember, shareGroupExpense, unshareGroupExpense } from '@service/expense-group/expense-group.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

/*
 * Two requests on one group at the same time take turns on the group's lock: whichever is second
 * sees what the first did, so nothing is ever shared in a deleted group or with a removed person.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('expense group changes at the same time', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const DAY = new Date('2026-07-10T12:00:00Z');
  const actorOf = (household: Household) => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const dinner = await addTransaction(em, household, { amount: -60, date: DAY, status: 'BOOKED' });
    const payback = await addTransaction(em, household, { amount: 20, date: DAY, status: 'BOOKED' });
    return { ...(await newGroup(household)), dinner, household, payback };
  }

  async function newGroup(household: Household) {
    const actor = actorOf(household);
    const group = await createExpenseGroup(db.em(), actor, { currencyCode: 'EUR', members: [{ name: 'Alice' }, { name: 'Bob' }], name: 'Trip' });
    const [you, alice, bob] = group.members.map((member) => member.expenseGroupMemberKey) as [number, number, number];
    const groupKey = group.expenseGroupKey;
    return {
      alice,
      bob,
      deleteGroup: () => deleteExpenseGroup(db.em(), actor, groupKey),
      groupKey,
      removeAlice: () => removeExpenseGroupMember(db.em(), actor, groupKey, alice),
      settle: (transactionKey?: number) => recordGroupSettlement(db.em(), actor, groupKey, { amount: 5, fromMemberKey: alice, settledOn: '2026-07-12', toMemberKey: you, transactionKey }),
      share: (transactionKey: number, members: number[] = [you, alice]) => shareGroupExpense(db.em(), actor, groupKey, { method: 'equal', paidByMemberKey: you, shares: members.map((memberKey) => ({ memberKey })), transactionKey }),
      unshare: (transactionKey: number) => unshareGroupExpense(db.em(), actor, groupKey, transactionKey),
      you,
    };
  }
  type Context = Awaited<ReturnType<typeof setup>>;

  /** `ok`, or the refusal's status and code; anything that is not a refusal (a deadlock) is thrown on. */
  const outcome = (request: Promise<unknown>): Promise<string> => request.then(() => 'ok', (error: unknown) => {
    const { code, status } = error as { code?: string; status?: number };
    if (status === undefined || status >= 500) throw error;
    return `${status} ${code ?? ''}`;
  });

  const execute = <T>(sql: string, params: unknown[] = []) => db.em().getConnection().execute<T[]>(sql, params);

  /** Until `count` sessions of this database wait for a lock. */
  const waiting = (count: number) => vi.waitFor(async () => {
    const [row] = await execute<{ n: number }>('select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = \'Lock\'');
    expect(row!.n).toBeGreaterThanOrEqual(count);
  }, { interval: 10, timeout: 5000 });

  /** Start `first`, then `second`, while another session holds the row, and let them go. */
  async function inOrder(table: 'expense_group' | 'transaction', key: number, first: () => Promise<unknown>, second: () => Promise<unknown>): Promise<string[]> {
    const holder = db.em();
    await holder.begin();
    let released = false;
    try {
      await holder.getConnection().execute(`select 1 from "${table}" where ${table}_key = ? for update`, [key], 'all', holder.getTransactionContext());
      const one = outcome(first());
      await waiting(1);
      const two = outcome(second());
      // Without a shared lock the second one finishes while the first still waits.
      await Promise.race([waiting(2), two]);
      await holder.rollback();
      released = true;
      return await Promise.all([one, two]);
    } finally {
      if (!released) await holder.rollback();
    }
  }

  /** What the rows say is live although its group, or a person in it, is gone. */
  const stranded = async (household: Household) => execute(`
    select 'expense' as what, e.transaction_key from expense_group_expense e
      join expense_group g on g.expense_group_key = e.expense_group_key
      join expense_group_member payer on payer.expense_group_member_key = e.paid_by_member_key
      where e.tenant_key = ? and e.deleted_at is null and (g.deleted_at is not null or payer.deleted_at is not null)
    union all select 'share', s.transaction_key from transaction_split s
      join expense_group_member m on m.expense_group_member_key = s.expense_group_member_key
      join expense_group g on g.expense_group_key = m.expense_group_key
      where s.tenant_key = ? and s.deleted_at is null and (g.deleted_at is not null or m.deleted_at is not null)
    union all select 'settlement', s.transaction_key from expense_group_settlement s
      join expense_group g on g.expense_group_key = s.expense_group_key
      join expense_group_member m on m.expense_group_member_key in (s.from_member_key, s.to_member_key)
      where s.tenant_key = ? and s.deleted_at is null and (g.deleted_at is not null or m.deleted_at is not null)`,
  [household.tenant.tenantKey, household.tenant.tenantKey, household.tenant.tenantKey]);

  const second: [string, (context: Context) => Promise<unknown>, string][] = [
    ['deleting the group', (context) => context.deleteGroup(), '409 expense_group_not_empty'],
    ['removing a person', (context) => context.removeAlice(), '409 expense_group_member_in_use'],
  ];
  const first: [string, (context: Context) => Promise<unknown>, (context: Context) => number][] = [
    ['sharing an expense', (context) => context.share(context.dinner.transactionKey), (context) => context.dinner.transactionKey],
    ['recording a settlement', (context) => context.settle(context.payback.transactionKey), (context) => context.payback.transactionKey],
  ];

  for (const [adding, add, rowOf] of first) {
    it.each(second)(`${adding}, then %s: the second is refused`, async (_label, remove, refusal) => {
      const context = await setup();
      expect(await inOrder('transaction', rowOf(context), () => add(context), () => remove(context))).toEqual(['ok', refusal]);
      expect(await stranded(context.household)).toEqual([]);
    });

    it(`deleting the group, then ${adding}: the group is missing`, async () => {
      const context = await setup();
      expect(await inOrder('expense_group', context.groupKey, () => context.deleteGroup(), () => add(context))).toEqual(['ok', '404 not_found']);
      expect(await stranded(context.household)).toEqual([]);
    });

    it(`removing a person, then ${adding} with them: they are not in the group`, async () => {
      const context = await setup();
      const [removed, added] = await inOrder('expense_group', context.groupKey, () => context.removeAlice(), () => add(context));
      expect(removed).toBe('ok');
      expect(added).toMatch(/^400 expense_group_/);
      expect(await stranded(context.household)).toEqual([]);
    });
  }

  it('changing a share to bring a person in, while they are removed: they are not in the group', async () => {
    const context = await setup();
    await context.share(context.dinner.transactionKey, [context.you, context.bob]);
    expect(await inOrder('expense_group', context.groupKey, () => context.removeAlice(), () => context.share(context.dinner.transactionKey))).toEqual(['ok', '400 expense_group_shares_invalid']);
    expect(await stranded(context.household)).toEqual([]);
  });

  it('adding the same household member twice at once adds them once', async () => {
    const context = await setup();
    await removeExpenseGroupMember(db.em(), actorOf(context.household), context.groupKey, context.you);
    const add = () => addExpenseGroupMember(db.em(), actorOf(context.household), context.groupKey, { appuserKey: context.household.appuser.appuserKey, name: '' });
    expect(await inOrder('expense_group', context.groupKey, add, add)).toEqual(['ok', '400 expense_group_member_invalid']);
  });

  it('requests at once leave nothing in a deleted group, and never deadlock', async () => {
    const seed = Number(process.env['EXPENSE_GROUP_SEED'] ?? 20261224);
    let state = seed;
    const random = (below: number) => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      return (state >>> 8) % below;
    };
    const { household } = await setup();
    const expense = () => addTransaction(db.em(), household, { amount: -60, date: DAY, status: 'BOOKED' });
    const deleteRow = async (key: number) => {
      const em = db.em();
      await deleteTransactions(em, actorOf(household), await em.find(Transaction, { deletedAt: null, transactionKey: key }, { filters: false, populate: ['accountKey'] }));
    };

    for (let round = 0; round < 60; round++) {
      const [one, two] = [await expense(), await expense()];
      const payback = await addTransaction(db.em(), household, { amount: 20, date: DAY, status: 'BOOKED' });
      const [here, there] = [await newGroup(household), await newGroup(household)];
      if (random(2)) await here.share(one.transactionKey);
      const rows = [one.transactionKey, two.transactionKey];
      const operations: [string, () => Promise<unknown>][] = [
        ['share', () => here.share(rows[0]!)],
        ['share with another person', () => here.share(rows[0]!, [here.you, here.bob])],
        ['share elsewhere', () => there.share(rows[0]!)],
        ['share the other', () => here.share(rows[1]!)],
        ['unshare', () => here.unshare(rows[0]!)],
        ['settle', () => here.settle()],
        ['settle with a transaction', () => here.settle(payback.transactionKey)],
        ['delete the transaction', () => deleteRow(rows[0]!)],
        ['delete the payback', () => deleteRow(payback.transactionKey)],
        ['remove a person', here.removeAlice],
        ['delete the group', here.deleteGroup],
        ['delete the other group', there.deleteGroup],
      ];
      const picked = [random(operations.length), random(operations.length), 9 + random(3)].map((index) => operations[index]!);
      const pauses = picked.map(() => random(6));
      const outcomes = await Promise.all(picked.map(async ([, run], index) => {
        await new Promise((resolve) => { setTimeout(resolve, pauses[index]); });
        return outcome(run());
      }));
      const happened = `seed ${seed}, round ${round}: ${picked.map(([name], index) => `${name} (${outcomes[index]})`).join(', ')}`;
      expect({ happened, stranded: await stranded(household) }).toEqual({ happened, stranded: [] });
    }
  }, 90_000);
});
