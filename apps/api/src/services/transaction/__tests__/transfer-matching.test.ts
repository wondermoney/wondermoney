import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addCategory, addPartner, addTransaction, currencyFor, type Household, seedHousehold, type StatusName } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { Goal } from '@entity/Goal';
import { GoalAccountLink } from '@entity/GoalAccountLink';
import { Portfolio } from '@entity/Portfolio';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';

import { planTransfers, reconcileTransfers, rematchTransfersAfterEdit, type TransferRow } from '../transfer-matching.service';

/*
 * A synced credit is income unless it is one half of a transfer between two accounts of the
 * same household: an outgoing and an incoming booked row of the same amount and currency, a few days
 * apart at most. Only such a matched pair is typed TRANSFER_OUT / TRANSFER_IN, which reports leave out.
 */
describe('transfer matching', () => {
  // The real server when TEST_POSTGRES_URL is set (two members, a pool of connections), else PGlite.
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  let sequence = 0;

  async function type(em: EntityManager, name: string): Promise<TransactionType> {
    return (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
  }

  async function household() {
    const em = db.em();
    const seeded = await seedHousehold(em);
    const types = { DEPOSIT: await type(em, 'DEPOSIT'), PAYMENT: await type(em, 'PAYMENT'), TRANSFER_IN: await type(em, 'TRANSFER_IN'), TRANSFER_OUT: await type(em, 'TRANSFER_OUT') };
    await em.flush();
    const savings = await addAccount(em, seeded, { name: 'Savings' });
    return { current: seeded.account, em, household: seeded, savings, types };
  }

  type TypeName = 'DEPOSIT' | 'PAYMENT' | 'TRANSFER_IN' | 'TRANSFER_OUT';
  interface RowInput { account: Account; amount: number; appuser?: Appuser; date: string; hidden?: boolean; manual?: boolean; status?: StatusName; type?: TypeName }

  /** A row as the sync stores it (provider id set, DEPOSIT for a credit, PAYMENT for a debit), unless `manual`. */
  async function row(ctx: Awaited<ReturnType<typeof household>>, input: RowInput, target: Household = ctx.household): Promise<Transaction> {
    const typeName = input.type ?? (input.amount >= 0 ? 'DEPOSIT' : 'PAYMENT');
    return addTransaction(ctx.em, target, {
      account: input.account,
      amount: input.amount,
      appuser: input.appuser,
      // A row settles in its account's currency.
      currency: input.account.currencyKey,
      date: day(input.date),
      enableBankingTransactionId: input.manual ? undefined : `eb-${++sequence}`,
      hidden: input.hidden,
      status: input.status ?? 'BOOKED',
      type: await type(ctx.em, typeName),
    });
  }

  async function reconcile(tenantKey: number, options: { apply?: boolean; from?: Date } = {}) {
    return reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: options.apply ?? true, from: options.from, source: 'test', tenantKey });
  }

  /** Each row's stored type name and counterpart key, read fresh. */
  async function stored(...rows: Transaction[]) {
    const found = await db.em().find(Transaction, { transactionKey: { $in: rows.map((r) => r.transactionKey) } }, { filters: false, populate: ['transactionTypeKey'] });
    const byKey = new Map(found.map((t) => [t.transactionKey, t]));
    return rows.map((r) => {
      const t = byKey.get(r.transactionKey);
      return { counterpart: t?.transferCounterpartKey?.transactionKey ?? null, type: t?.transactionTypeKey?.name };
    });
  }

  it('pairs an outgoing payment with the same amount arriving on another household account, both ways', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-03' });
    const into = await row(ctx, { account: ctx.savings, amount: 500, date: '2026-07-04' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(out, into)).toEqual([{ counterpart: into.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }]);
  });

  it('never pairs a row on a deleted account, and keeps a pair made before the account was deleted', async () => {
    const ctx = await household();
    const before = [await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03' }), await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' })] as const;
    await reconcile(ctx.household.tenant.tenantKey);
    const left = [
      await row(ctx, { account: ctx.savings, amount: 500, date: '2026-07-03', manual: true, type: 'TRANSFER_IN' }),
      await row(ctx, { account: ctx.savings, amount: -70, date: '2026-07-03' }),
    ];
    const live = [await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-04' }), await row(ctx, { account: ctx.current, amount: 70, date: '2026-07-04' })];
    await db.em().nativeUpdate(Account, { accountKey: ctx.savings.accountKey }, { deletedAt: new Date() }, { filters: false });

    await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(...left, ...live)).toEqual([
      { counterpart: null, type: 'TRANSFER_IN' }, { counterpart: null, type: 'PAYMENT' }, { counterpart: null, type: 'PAYMENT' }, { counterpart: null, type: 'DEPOSIT' },
    ]);
    expect(await stored(...before)).toEqual([{ counterpart: before[1].transactionKey, type: 'TRANSFER_OUT' }, { counterpart: before[0].transactionKey, type: 'TRANSFER_IN' }]);
  });

  it('leaves a salary with no matching outgoing payment as a deposit', async () => {
    const ctx = await household();
    const salary = await row(ctx, { account: ctx.current, amount: 2000, date: '2026-07-01' });
    const rent = await row(ctx, { account: ctx.current, amount: -800, date: '2026-07-02' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(salary, rent)).toEqual([{ counterpart: null, type: 'DEPOSIT' }, { counterpart: null, type: 'PAYMENT' }]);
  });

  it('pairs rows three days apart, but not four', async () => {
    const ctx = await household();
    const out3 = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
    const in3 = await row(ctx, { account: ctx.savings, amount: 100, date: '2026-07-06' });
    const out4 = await row(ctx, { account: ctx.current, amount: -70, date: '2026-07-03' });
    const in4 = await row(ctx, { account: ctx.savings, amount: 70, date: '2026-07-07' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(out3, in3)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    expect((await stored(out4, in4)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
  });

  it('never pairs rows on the same account, with different amounts, or in different currencies', async () => {
    const ctx = await household();
    const usd = ctx.em.create(Currency, { code: 'USD', num: '840' }, { partial: true });
    await ctx.em.flush();
    const sameAccountOut = await row(ctx, { account: ctx.current, amount: -40, date: '2026-07-03' });
    const sameAccountIn = await row(ctx, { account: ctx.current, amount: 40, date: '2026-07-03' });
    const shortOut = await row(ctx, { account: ctx.current, amount: -60, date: '2026-07-03' });
    const longIn = await row(ctx, { account: ctx.savings, amount: 60.01, date: '2026-07-03' });
    const eurOut = await row(ctx, { account: ctx.current, amount: -25, date: '2026-07-03' });
    const usdIn = await row(ctx, { account: ctx.savings, amount: 25, date: '2026-07-03' });
    usdIn.settlementCurrencyKey = usd;
    await ctx.em.flush();

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(sameAccountOut, sameAccountIn, shortOut, longIn, eurOut, usdIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'PAYMENT', 'DEPOSIT', 'PAYMENT', 'DEPOSIT']);
  });

  it('never pairs rows of two different households', async () => {
    const ctx = await household();
    const other = await seedHousehold(ctx.em);
    const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-07-03' });
    const into = await row(ctx, { account: other.account, amount: 300, date: '2026-07-03' }, other);

    await reconcile(ctx.household.tenant.tenantKey);
    await reconcile(other.tenant.tenantKey);

    expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
  });

  it('pairs with the closest date when several rows match', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -200, date: '2026-07-03' });
    const far = await row(ctx, { account: ctx.savings, amount: 200, date: '2026-07-01' });
    const near = await row(ctx, { account: ctx.savings, amount: 200, date: '2026-07-04' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(out, far, near)).toEqual([{ counterpart: near.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: null, type: 'DEPOSIT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }]);
  });

  it('leaves a tie unpaired: two incoming rows equally close to one outgoing', async () => {
    const ctx = await household();
    const third = await addAccount(ctx.em, ctx.household, { name: 'Joint' });
    const out = await row(ctx, { account: ctx.current, amount: -150, date: '2026-07-03' });
    const a = await row(ctx, { account: ctx.savings, amount: 150, date: '2026-07-04' });
    const b = await row(ctx, { account: third, amount: 150, date: '2026-07-02' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(out, a, b)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'DEPOSIT']);
  });

  it('resolves a tie once the closer match of one of its rows is taken', () => {
    const base = { booked: true, counterpartKey: null, currencyKey: 1, deleted: false, hidden: false, incomeCategory: null, privateTo: null, synced: true, transferRate: null, userTyped: false };
    const rows: TransferRow[] = [
      { ...base, accountKey: 1, cents: -10_000, day: 3, transactionKey: 1, typeName: 'PAYMENT' },
      { ...base, accountKey: 2, cents: 10_000, day: 3, transactionKey: 2, typeName: 'DEPOSIT' },
      { ...base, accountKey: 1, cents: -10_000, day: 4, transactionKey: 3, typeName: 'PAYMENT' },
      { ...base, accountKey: 3, cents: 10_000, day: 5, transactionKey: 4, typeName: 'DEPOSIT' },
    ];

    // 3 is one day from both 2 and 4; 2 goes to 1 (same day), which leaves 3 with 4 alone.
    const plan = planTransfers(rows);

    expect(plan.changes.map((change) => [change.transactionKey, change.counterpartKey.to])).toEqual([[1, 2], [2, 1], [3, 4], [4, 3]]);
  });

  it('pairs only booked, visible rows', async () => {
    const ctx = await household();
    const pendingOut = await row(ctx, { account: ctx.current, amount: -90, date: '2026-07-03', status: 'PENDING' });
    const pendingIn = await row(ctx, { account: ctx.savings, amount: 90, date: '2026-07-03' });
    const hiddenOut = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03', hidden: true });
    const hiddenIn = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(pendingOut, pendingIn, hiddenOut, hiddenIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'PAYMENT', 'DEPOSIT']);
  });

  it('never pairs a soft-deleted row', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -90, date: '2026-07-03' });
    const deletedIn = await row(ctx, { account: ctx.savings, amount: 90, date: '2026-07-03' });
    deletedIn.deletedAt = new Date();
    await ctx.em.flush();

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(out, deletedIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
  });

  it('pairs a synced payment with a manual transfer the user entered, without changing the manual row', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -250, date: '2026-07-03' });
    const manualIn = await row(ctx, { account: ctx.savings, amount: 250, date: '2026-07-03', manual: true, type: 'TRANSFER_IN' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(out, manualIn)).toEqual([{ counterpart: manualIn.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }]);
  });

  it('links two transfers a person typed on two accounts, the two sides of one file import, without re-typing either', async () => {
    const ctx = await household();
    const manualOut = await row(ctx, { account: ctx.current, amount: -400, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
    const manualIn = await row(ctx, { account: ctx.savings, amount: 400, date: '2026-07-03', manual: true, type: 'TRANSFER_IN' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(manualOut, manualIn)).toEqual([{ counterpart: manualIn.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: manualOut.transactionKey, type: 'TRANSFER_IN' }]);
  });

  it('prefers no pair to a guess: two typed transfers out equally close to one in stay unlinked', async () => {
    const ctx = await household();
    const card = await addAccount(ctx.em, ctx.household, { name: 'Card' });
    const first = await row(ctx, { account: ctx.current, amount: -400, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
    const second = await row(ctx, { account: card, amount: -400, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
    const into = await row(ctx, { account: ctx.savings, amount: 400, date: '2026-07-03', manual: true, type: 'TRANSFER_IN' });

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(first, second, into)).map((r) => r.counterpart)).toEqual([null, null, null]);
  });

  it('never re-types a manual deposit or payment: the user chose that type', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -250, date: '2026-07-03' });
    const manualDeposit = await row(ctx, { account: ctx.savings, amount: 250, date: '2026-07-03', manual: true });

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(out, manualDeposit)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
  });

  it('never re-types a synced row whose type a user changed', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -120, date: '2026-07-03' });
    const into = await row(ctx, { account: ctx.savings, amount: 120, date: '2026-07-03' });
    ctx.em.create(TransactionAuditLog, { actorType: TransactionAuditActorType.USER, appuserKey: ctx.household.appuser, changes: { transactionTypeKey: { from: 'TRANSFER_IN', to: 'DEPOSIT' } }, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: ctx.household.tenant, transactionKey: into }, { partial: true });
    await ctx.em.flush();

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
  });

  it('counts only type changes a user made in this household, never a note or another household\'s entry', async () => {
    const ctx = await household();
    const other = await seedHousehold(ctx.em);
    const out = await row(ctx, { account: ctx.current, amount: -130, date: '2026-07-03' });
    const into = await row(ctx, { account: ctx.savings, amount: 130, date: '2026-07-03' });
    // A note a user wrote, and a type change filed under another household: neither is this household's user-set type.
    ctx.em.create(TransactionAuditLog, { actorType: TransactionAuditActorType.USER, appuserKey: ctx.household.appuser, changes: { notes: { from: null, to: 'rent share' } }, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: ctx.household.tenant, transactionKey: into }, { partial: true });
    ctx.em.create(TransactionAuditLog, { actorType: TransactionAuditActorType.USER, appuserKey: other.appuser, changes: { transactionTypeKey: { from: 'TRANSFER_OUT', to: 'PAYMENT' } }, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: other.tenant, transactionKey: out }, { partial: true });
    await ctx.em.flush();

    await reconcile(ctx.household.tenant.tenantKey);

    expect((await stored(out, into)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
  });

  it('is idempotent: a second run changes nothing and writes no audit rows', async () => {
    const ctx = await household();
    await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-03' });
    await row(ctx, { account: ctx.savings, amount: 500, date: '2026-07-03' });
    await reconcile(ctx.household.tenant.tenantKey);
    const auditRows = await db.em().count(TransactionAuditLog, {});

    const second = await reconcile(ctx.household.tenant.tenantKey);

    expect(second).toMatchObject({ pairsDissolved: 0, pairsMatched: 0, rowsChanged: 0 });
    expect(await db.em().count(TransactionAuditLog, {})).toBe(auditRows);
  });

  it('audits every change it makes as a system edit', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-03' });
    await row(ctx, { account: ctx.savings, amount: 500, date: '2026-07-03' });

    await reconcile(ctx.household.tenant.tenantKey);

    const audits = await db.em().find(TransactionAuditLog, { transactionKey: out });
    expect(audits).toEqual([expect.objectContaining({ actorType: TransactionAuditActorType.SYNC, changes: { transactionTypeKey: { from: 'PAYMENT', to: 'TRANSFER_OUT' }, transferCounterpartKey: { from: null, to: expect.any(Number) } }, eventType: TransactionAuditEventType.SYSTEM_EDIT, source: 'test' })]);
  });

  it('dissolves a pair once one side no longer settles, and gives the synced side its own type back', async () => {
    const ctx = await household();
    const out = await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-03' });
    const into = await row(ctx, { account: ctx.savings, amount: 500, date: '2026-07-03' });
    await reconcile(ctx.household.tenant.tenantKey);
    const em = db.em();
    const voided = await em.findOneOrFail(Transaction, { transactionKey: into.transactionKey });
    voided.transactionStatusKey = ctx.household.statuses.EXPIRED;
    await em.flush();

    const result = await reconcile(ctx.household.tenant.tenantKey);

    expect(result.pairsDissolved).toBe(1);
    expect(await stored(out, into)).toEqual([{ counterpart: null, type: 'PAYMENT' }, { counterpart: null, type: 'DEPOSIT' }]);
  });

  it('retypes a synced credit stored as a transfer as a deposit, unless it pairs', async () => {
    const ctx = await household();
    const salary = await row(ctx, { account: ctx.current, amount: 2000, date: '2026-01-01', type: 'TRANSFER_IN' });
    const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-01-05' });
    const ownTransfer = await row(ctx, { account: ctx.savings, amount: 300, date: '2026-01-05', type: 'TRANSFER_IN' });
    const manualTransfer = await row(ctx, { account: ctx.savings, amount: 999, date: '2026-01-09', manual: true, type: 'TRANSFER_IN' });

    const result = await reconcile(ctx.household.tenant.tenantKey);

    expect(await stored(salary, out, ownTransfer, manualTransfer)).toEqual([
      { counterpart: null, type: 'DEPOSIT' },
      { counterpart: ownTransfer.transactionKey, type: 'TRANSFER_OUT' },
      { counterpart: out.transactionKey, type: 'TRANSFER_IN' },
      { counterpart: null, type: 'TRANSFER_IN' },
    ]);
    expect(result).toMatchObject({ pairsMatched: 1, retypedAsIncome: 1 });
  });

  it('writes nothing on a dry run, and reports what it would do', async () => {
    const ctx = await household();
    const salary = await row(ctx, { account: ctx.current, amount: 2000, date: '2026-01-01', type: 'TRANSFER_IN' });
    const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-01-05' });
    const into = await row(ctx, { account: ctx.savings, amount: 300, date: '2026-01-05' });

    const result = await reconcile(ctx.household.tenant.tenantKey, { apply: false });

    expect(result).toMatchObject({ pairsMatched: 1, retypedAsIncome: 1, rowsChanged: 3 });
    expect(await stored(salary, out, into)).toEqual([{ counterpart: null, type: 'TRANSFER_IN' }, { counterpart: null, type: 'PAYMENT' }, { counterpart: null, type: 'DEPOSIT' }]);
    expect(await db.em().count(TransactionAuditLog, {})).toBe(0);
  });

  it('only looks at rows from `from` on, less the matching window', async () => {
    const ctx = await household();
    const oldOut = await row(ctx, { account: ctx.current, amount: -500, date: '2026-01-03' });
    const oldIn = await row(ctx, { account: ctx.savings, amount: 500, date: '2026-01-03' });
    const newOut = await row(ctx, { account: ctx.current, amount: -40, date: '2026-07-03' });
    const newIn = await row(ctx, { account: ctx.savings, amount: 40, date: '2026-07-04' });

    await reconcile(ctx.household.tenant.tenantKey, { from: day('2026-07-01') });

    expect((await stored(oldOut, oldIn, newOut, newIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'TRANSFER_OUT', 'TRANSFER_IN']);
  });

  /*
   * Income is not a transfer. Matching alone, on amount and dates, would hide a salary from income
   * because a rent of the same amount left another account two days later. So a synced row in the
   * built-in Income category or one under it is never re-typed as a transfer, whoever categorized
   * it; only a guessed Income category gives way to a row a person typed as a transfer. No other
   * category, whoever chose it, has a say.
   */
  describe('rows categorized as income', () => {
    async function incomeCategory(em: EntityManager): Promise<Category> {
      const found = await em.findOne(Category, { isSystemCategory: true, name: 'INCOME', tenantKey: null }, { filters: false });
      if (found) return found;
      const created = em.create(Category, { bgColor: '#bfdbfe', isSystemCategory: true, name: 'INCOME', textColor: '#111827' }, { partial: true });
      await em.flush();
      return created;
    }

    /** Puts `category` on `transaction` the way the categorizer that gave `reason` stores it. */
    async function categorize(ctx: Awaited<ReturnType<typeof household>>, transaction: Transaction, category: Category, reason: string) {
      const source = reason === 'user_edit' ? Source.USER : reason.startsWith('rule:') ? Source.RULE : Source.DETERMINISTIC;
      ctx.em.create(AppuserTransactionCategory, { appuserKey: transaction.appuserKey ?? ctx.household.appuser, categoryKey: category, source, transactionKey: transaction }, { partial: true });
      transaction.categorizationReason = reason;
      await ctx.em.flush();
    }

    it.each([
      { held: true, reason: null, source: Source.USER },
      { held: true, reason: null, source: Source.RULE },
      { held: false, reason: null, source: Source.DETERMINISTIC },
      { held: false, reason: null, source: Source.OPENAI },
      { held: false, reason: 'stats_top_count', source: Source.DETERMINISTIC },
    ])('holds income from a transfer a person marked by who set it: $source, reason $reason', async ({ held, reason, source }) => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const into = await row(ctx, { account: ctx.savings, amount: 300, date: '2026-07-03' });
      ctx.em.create(AppuserTransactionCategory, { appuserKey: ctx.household.appuser, categoryKey: salaryCategory, source, transactionKey: into }, { partial: true });
      into.categorizationReason = reason ?? undefined;
      await ctx.em.flush();

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(into))[0]).toEqual({ counterpart: held ? null : out.transactionKey, type: held ? 'DEPOSIT' : 'TRANSFER_IN' });
    });

    async function twoMembersSharing() {
      const ctx = await household();
      const partner = await addPartner(ctx.em, ctx.household);
      // The partner's own account, shared with the household like the owner's current account.
      const partnersShared = await addAccount(ctx.em, ctx.household, { name: "Partner's current", owner: partner });
      return { ...ctx, partner, partnersShared };
    }

    it('leaves a salary categorized as income a deposit when a rent of the same amount leaves another member\'s shared account two days later', async () => {
      const ctx = await twoMembersSharing();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const housing = await addCategory(ctx.em, ctx.household, 'Housing');
      const salary = await row(ctx, { account: ctx.current, amount: 2000, date: '2026-07-01' });
      const rent = await row(ctx, { account: ctx.partnersShared, amount: -2000, appuser: ctx.partner, date: '2026-07-03' });
      // The learned categorizer put both: neither was a person's choice.
      await categorize(ctx, salary, salaryCategory, 'stats_top_count');
      await categorize(ctx, rent, housing, 'stats_top_count');

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result).toMatchObject({ pairsMatched: 0, rowsChanged: 0 });
      expect(await stored(salary, rent)).toEqual([{ counterpart: null, type: 'DEPOSIT' }, { counterpart: null, type: 'PAYMENT' }]);
    });

    it('never re-types a row in the Income category itself, nor an outgoing one', async () => {
      const ctx = await household();
      const income = await incomeCategory(ctx.em);
      // A refund of a payment out, categorized as income by the categorizer.
      const out = await row(ctx, { account: ctx.current, amount: -75, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 75, date: '2026-07-03' });
      await categorize(ctx, out, income, 'ai_suggested');

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('holds a split with one line in Income', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 300, date: '2026-07-03' });
      ctx.em.create(TransactionSplit, { amount: 200, position: 0, tenantKey: ctx.household.tenant, transactionKey: into }, { partial: true });
      ctx.em.create(TransactionSplit, { amount: 100, categoryKey: salaryCategory, position: 1, tenantKey: ctx.household.tenant, transactionKey: into }, { partial: true });
      await ctx.em.flush();

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('lets a soft-deleted Income subcategory, and a split line removed since, hold nothing', async () => {
      const ctx = await household();
      const oldSalary = await addCategory(ctx.em, ctx.household, 'Old salary', await incomeCategory(ctx.em));
      oldSalary.deletedAt = new Date();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 300, date: '2026-07-03' });
      await categorize(ctx, into, oldSalary, 'stats_top_count');
      ctx.em.create(TransactionSplit, { amount: 300, categoryKey: salaryCategory, deletedAt: new Date(), position: 0, tenantKey: ctx.household.tenant, transactionKey: into }, { partial: true });
      await ctx.em.flush();

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('pairs rows a person or a rule put in any other category, such as a household\'s own Transfers category on both sides', async () => {
      const ctx = await household();
      const transfers = await addCategory(ctx.em, ctx.household, 'Transfers');
      const gifts = await addCategory(ctx.em, ctx.household, 'Gifts');
      const ruleOut = await row(ctx, { account: ctx.current, amount: -250, date: '2026-07-03' });
      const ruleIn = await row(ctx, { account: ctx.savings, amount: 250, date: '2026-07-03' });
      const userOut = await row(ctx, { account: ctx.current, amount: -40, date: '2026-07-10' });
      const userIn = await row(ctx, { account: ctx.savings, amount: 40, date: '2026-07-10' });
      await categorize(ctx, ruleOut, transfers, 'rule:9');
      await categorize(ctx, ruleIn, transfers, 'rule:9');
      await categorize(ctx, userIn, gifts, 'user_edit');

      await reconcile(ctx.household.tenant.tenantKey);

      expect(await stored(ruleOut, ruleIn, userOut, userIn)).toEqual([
        { counterpart: ruleIn.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: ruleOut.transactionKey, type: 'TRANSFER_IN' },
        { counterpart: userIn.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: userOut.transactionKey, type: 'TRANSFER_IN' },
      ]);
    });

    it('still pairs uncategorized rows of two members\' shared accounts', async () => {
      const ctx = await twoMembersSharing();
      const out = await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-01' });
      const into = await row(ctx, { account: ctx.partnersShared, amount: 500, appuser: ctx.partner, date: '2026-07-03' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect(await stored(out, into)).toEqual([{ counterpart: into.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }]);
    });

    it('pairs a guessed Income row with a transfer a person typed, and re-types it', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const manualOut = await row(ctx, { account: ctx.current, amount: -600, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const guessedIn = await row(ctx, { account: ctx.savings, amount: 600, date: '2026-07-04' });
      await categorize(ctx, guessedIn, salaryCategory, 'bayes_suggested');

      await reconcile(ctx.household.tenant.tenantKey);

      expect(await stored(manualOut, guessedIn)).toEqual([{ counterpart: guessedIn.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: manualOut.transactionKey, type: 'TRANSFER_IN' }]);
    });

    it('never pairs an Income row a person, their merchant mapping or a rule chose, even with a transfer a person typed', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const rows = [];
      for (const [index, reason] of ['user_edit', 'user_mapping', 'rule:5'].entries()) {
        const date = `2026-07-${String(3 + index * 7).padStart(2, '0')}`;
        const manualOut = await row(ctx, { account: ctx.current, amount: -600, date, manual: true, type: 'TRANSFER_OUT' });
        const chosenIn = await row(ctx, { account: ctx.savings, amount: 600, date });
        await categorize(ctx, chosenIn, salaryCategory, reason);
        rows.push(manualOut, chosenIn);
      }

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(...rows)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'DEPOSIT', 'TRANSFER_OUT', 'DEPOSIT', 'TRANSFER_OUT', 'DEPOSIT']);
    });

    it('still links a row a person typed as a transfer, whatever its own category', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const out = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03' });
      const manualIn = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03', manual: true, type: 'TRANSFER_IN' });
      await categorize(ctx, manualIn, salaryCategory, 'user_edit');

      await reconcile(ctx.household.tenant.tenantKey);

      expect(await stored(out, manualIn)).toEqual([{ counterpart: manualIn.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }]);
    });

    it('dissolves a stored pair whose synced income side is categorized as income, and gives the salary its type back', async () => {
      const ctx = await twoMembersSharing();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const salary = await row(ctx, { account: ctx.current, amount: 2000, date: '2026-07-01' });
      const rent = await row(ctx, { account: ctx.partnersShared, amount: -2000, appuser: ctx.partner, date: '2026-07-03' });
      // The pair an earlier run made.
      await reconcile(ctx.household.tenant.tenantKey);
      expect((await stored(salary, rent)).map((r) => r.type)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
      await categorize(ctx, salary, salaryCategory, 'bayes_suggested');

      const result = await reconcile(ctx.household.tenant.tenantKey, { from: day('2026-07-01') });

      expect(result).toMatchObject({ pairsDissolved: 1, pairsMatched: 0, retypedAsIncome: 1, rowsChanged: 2 });
      expect(await stored(salary, rent)).toEqual([{ counterpart: null, type: 'DEPOSIT' }, { counterpart: null, type: 'PAYMENT' }]);
      // And it stays so.
      expect(await reconcile(ctx.household.tenant.tenantKey)).toMatchObject({ rowsChanged: 0 });
    });

    it('keeps a stored pair a rule has since put in another category', async () => {
      const ctx = await household();
      const housing = await addCategory(ctx.em, ctx.household, 'Housing');
      const out = await row(ctx, { account: ctx.current, amount: -900, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 900, date: '2026-07-03' });
      await reconcile(ctx.household.tenant.tenantKey);
      await categorize(ctx, out, housing, 'rule:3');

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result).toMatchObject({ pairsDissolved: 0, rowsChanged: 0 });
      expect((await stored(out, into)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('reads only the household\'s own categories: another household\'s income never holds its rows, nor theirs its own', async () => {
      const ctx = await household();
      const other = await seedHousehold(ctx.em);
      const otherSavings = await addAccount(ctx.em, other, { name: 'Their savings' });
      const salaryCategory = await addCategory(ctx.em, other, 'Their salary', await incomeCategory(ctx.em));
      const out = await row(ctx, { account: ctx.current, amount: -700, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 700, date: '2026-07-03' });
      const theirOut = await row(ctx, { account: other.account, amount: -700, date: '2026-07-03' }, other);
      const theirIn = await row(ctx, { account: otherSavings, amount: 700, date: '2026-07-03' }, other);
      await categorize(ctx, theirIn, salaryCategory, 'stats_top_count');

      await reconcile(ctx.household.tenant.tenantKey);
      await reconcile(other.tenant.tenantKey);

      expect((await stored(out, into, theirOut, theirIn)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN', 'PAYMENT', 'DEPOSIT']);
    });

    it('lets a guessed Income row give way only to a row a person typed as a transfer, in planning', () => {
      const base = { booked: true, counterpartKey: null, currencyKey: 1, deleted: false, hidden: false, incomeCategory: null, privateTo: null, synced: true, transferRate: null, userTyped: false };
      const plan = (incoming: Partial<TransferRow>, outgoing: Partial<TransferRow>) => planTransfers([
        { ...base, accountKey: 1, cents: -200_000, day: 3, transactionKey: 1, typeName: 'PAYMENT', ...outgoing },
        { ...base, accountKey: 2, cents: 200_000, day: 1, transactionKey: 2, typeName: 'DEPOSIT', ...incoming },
      ]).pairsMatched;
      const anchor = { synced: false, typeName: 'TRANSFER_OUT' };

      expect(plan({ incomeCategory: 'guessed' }, {})).toBe(0);
      expect(plan({ incomeCategory: 'guessed' }, anchor)).toBe(1);
      expect(plan({ incomeCategory: 'guessed' }, { ...anchor, destinationAccounts: [] })).toBe(0);
      expect(plan({ incomeCategory: 'guessed' }, { ...anchor, destinationAccounts: [3] })).toBe(0);
      expect(plan({ incomeCategory: 'guessed' }, { ...anchor, destinationAccounts: [3, 2] })).toBe(1);
      expect(plan({ incomeCategory: 'chosen' }, anchor)).toBe(0);
      expect(plan({ incomeCategory: null }, {})).toBe(1);
      expect(plan({ incomeCategory: null }, { ...anchor, destinationAccounts: [] })).toBe(1);
    });

    it('never pairs a guessed Income row with a transfer a person marked as going to a portfolio or a goal', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const portfolio = ctx.em.create(Portfolio, { currencyKey: ctx.household.currency, name: 'Broker', portfolioOwnerAppuserKey: ctx.household.appuser, tenantKey: ctx.household.tenant }, { partial: true });
      const goal = ctx.em.create(Goal, { appuserKey: ctx.household.appuser, currencyKey: ctx.household.currency, name: 'House deposit', targetAmount: 20000, tenantKey: ctx.household.tenant }, { partial: true });
      const toBroker = await row(ctx, { account: ctx.current, amount: -600, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const salary = await row(ctx, { account: ctx.savings, amount: 600, date: '2026-07-04' });
      const toGoal = await row(ctx, { account: ctx.current, amount: -900, date: '2026-07-20', type: 'TRANSFER_OUT' });
      const bonus = await row(ctx, { account: ctx.savings, amount: 900, date: '2026-07-20' });
      toBroker.transferDestinationPortfolioKey = portfolio;
      toGoal.transferDestinationGoalKey = goal;
      // The second one a synced payment a person marked as a transfer.
      ctx.em.create(TransactionAuditLog, { actorType: TransactionAuditActorType.USER, appuserKey: ctx.household.appuser, changes: { transactionTypeKey: { from: 'PAYMENT', to: 'TRANSFER_OUT' } }, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: ctx.household.tenant, transactionKey: toGoal }, { partial: true });
      await categorize(ctx, salary, salaryCategory, 'bayes_suggested');
      await categorize(ctx, bonus, salaryCategory, 'stats_top_count');

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result).toMatchObject({ pairsMatched: 0, rowsChanged: 0 });
      expect(await stored(toBroker, salary, toGoal, bonus)).toEqual([
        { counterpart: null, type: 'TRANSFER_OUT' },
        { counterpart: null, type: 'DEPOSIT' },
        { counterpart: null, type: 'TRANSFER_OUT' },
        { counterpart: null, type: 'DEPOSIT' },
      ]);
    });

    it('pairs a guessed Income row with a transfer to a goal or a portfolio linked to the row\'s account, and not to one linked elsewhere', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const goal = (name: string) => ctx.em.create(Goal, { appuserKey: ctx.household.appuser, currencyKey: ctx.household.currency, name, targetAmount: 20000, tenantKey: ctx.household.tenant }, { partial: true });
      const emergencyFund = goal('Emergency fund');
      const holiday = goal('Holiday');
      ctx.em.create(GoalAccountLink, { accountKey: ctx.savings, goalKey: emergencyFund, tenantKey: ctx.household.tenant }, { partial: true });
      // Linked to an account, just not the one the money arrived on.
      ctx.em.create(GoalAccountLink, { accountKey: ctx.current, goalKey: holiday, tenantKey: ctx.household.tenant }, { partial: true });
      const broker = ctx.em.create(Portfolio, { currencyKey: ctx.household.currency, linkedAccountKey: ctx.savings, name: 'Broker', portfolioOwnerAppuserKey: ctx.household.appuser, tenantKey: ctx.household.tenant }, { partial: true });
      const pairs: Transaction[] = [];
      for (const [index, destination] of [{ goal: emergencyFund }, { goal: holiday }, { portfolio: broker }].entries()) {
        const date = `2026-07-${String(3 + index * 7).padStart(2, '0')}`;
        const out = await row(ctx, { account: ctx.current, amount: -500, date, manual: true, type: 'TRANSFER_OUT' });
        const into = await row(ctx, { account: ctx.savings, amount: 500, date });
        out.transferDestinationGoalKey = destination.goal;
        out.transferDestinationPortfolioKey = destination.portfolio;
        await categorize(ctx, into, salaryCategory, 'bayes_suggested');
        pairs.push(out, into);
      }

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(...pairs)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'DEPOSIT', 'TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('reads a goal\'s or a portfolio\'s linked accounts only from the household\'s own', async () => {
      const ctx = await household();
      const other = await seedHousehold(ctx.em);
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      // Another household's goal and portfolio, with rows of theirs that point at this household's savings.
      const theirGoal = ctx.em.create(Goal, { appuserKey: other.appuser, currencyKey: other.currency, name: 'Theirs', targetAmount: 100, tenantKey: other.tenant }, { partial: true });
      ctx.em.create(GoalAccountLink, { accountKey: ctx.savings, goalKey: theirGoal, tenantKey: other.tenant }, { partial: true });
      const theirPortfolio = ctx.em.create(Portfolio, { currencyKey: other.currency, linkedAccountKey: ctx.savings, name: 'Theirs', portfolioOwnerAppuserKey: other.appuser, tenantKey: other.tenant }, { partial: true });
      const toGoal = await row(ctx, { account: ctx.current, amount: -500, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const salary = await row(ctx, { account: ctx.savings, amount: 500, date: '2026-07-03' });
      const toPortfolio = await row(ctx, { account: ctx.current, amount: -700, date: '2026-07-20', manual: true, type: 'TRANSFER_OUT' });
      const bonus = await row(ctx, { account: ctx.savings, amount: 700, date: '2026-07-20' });
      toGoal.transferDestinationGoalKey = theirGoal;
      toPortfolio.transferDestinationPortfolioKey = theirPortfolio;
      await categorize(ctx, salary, salaryCategory, 'bayes_suggested');
      await categorize(ctx, bonus, salaryCategory, 'bayes_suggested');

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(toGoal, salary, toPortfolio, bonus)).map((r) => r.counterpart)).toEqual([null, null, null, null]);
    });

    it('dissolves a stored pair of a guessed Income row and a transfer a person has since marked as going to a portfolio', async () => {
      const ctx = await household();
      const salaryCategory = await addCategory(ctx.em, ctx.household, 'Salary', await incomeCategory(ctx.em));
      const toBroker = await row(ctx, { account: ctx.current, amount: -600, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const salary = await row(ctx, { account: ctx.savings, amount: 600, date: '2026-07-04' });
      await categorize(ctx, salary, salaryCategory, 'bayes_suggested');
      await reconcile(ctx.household.tenant.tenantKey);
      expect((await stored(toBroker, salary)).map((r) => r.counterpart)).toEqual([salary.transactionKey, toBroker.transactionKey]);
      const em = db.em();
      const marked = await em.findOneOrFail(Transaction, { transactionKey: toBroker.transactionKey }, { filters: false });
      marked.transferDestinationPortfolioKey = em.create(Portfolio, { currencyKey: ctx.household.currency, name: 'Broker', portfolioOwnerAppuserKey: ctx.household.appuser, tenantKey: ctx.household.tenant }, { partial: true });
      await em.flush();

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result).toMatchObject({ pairsDissolved: 1, pairsMatched: 0 });
      expect(await stored(toBroker, salary)).toEqual([{ counterpart: null, type: 'TRANSFER_OUT' }, { counterpart: null, type: 'DEPOSIT' }]);
    });
  });

  /*
   * After an edit, matching runs again over the edited rows' dates only: rows within the matching
   * window of an edited date may change; rows one window further out are read, so a row at the
   * edge is judged against every row it competes with, but never change; nothing else is read or
   * changed. The other half of a stored pair is always read, wherever it is.
   */
  describe('a run bounded to edited dates', () => {
    const rematch = (tenantKey: number, ...dates: string[]) => rematchTransfersAfterEdit(db.em(), { dates: dates.map(day), tenantKey });

    it('leaves pairs and leftovers outside the bounded range as they are', async () => {
      const ctx = await household();
      // Far from the edit: a leftover transfer a full run would make a deposit, and a pair it would form.
      const leftover = await row(ctx, { account: ctx.current, amount: 999, date: '2026-01-10', type: 'TRANSFER_IN' });
      const farOut = await row(ctx, { account: ctx.current, amount: -400, date: '2026-03-10' });
      const farIn = await row(ctx, { account: ctx.savings, amount: 400, date: '2026-03-10' });
      // Around the edit: a pair that forms.
      const out = await row(ctx, { account: ctx.current, amount: -50, date: '2025-06-10' });
      const into = await row(ctx, { account: ctx.savings, amount: 50, date: '2025-06-11' });

      const result = await rematch(ctx.household.tenant.tenantKey, '2025-06-10');

      expect(result).toMatchObject({ pairsMatched: 1, rowsChanged: 2 });
      expect((await stored(out, into, leftover, farOut, farIn)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_IN', 'PAYMENT', 'DEPOSIT']);
    });

    it('pairs an edited row with a row a full window away, at the edge of the range', async () => {
      const ctx = await household();
      const out = await row(ctx, { account: ctx.current, amount: -60, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 60, date: '2026-07-06' });

      await rematch(ctx.household.tenant.tenantKey, '2026-07-03');

      expect(await stored(out, into)).toEqual([{ counterpart: into.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }]);
    });

    it('never pairs an edge row with an edited one when a row beyond the edge is closer to it, and reads further to pair those two', async () => {
      const ctx = await household();
      const third = await addAccount(ctx.em, ctx.household, { name: 'Joint' });
      const edited = await row(ctx, { account: ctx.current, amount: -70, date: '2026-07-03' });
      const edge = await row(ctx, { account: ctx.savings, amount: 70, date: '2026-07-06' });
      // Two days from the edge row, three from the edited one: a full run pairs it with the edge row.
      const beyond = await row(ctx, { account: third, amount: -70, date: '2026-07-08' });

      const result = await rematch(ctx.household.tenant.tenantKey, '2026-07-03');

      expect(result).toMatchObject({ pairsMatched: 1, rowsChanged: 2 });
      expect(await stored(edited, edge, beyond)).toEqual([
        { counterpart: null, type: 'PAYMENT' },
        { counterpart: beyond.transactionKey, type: 'TRANSFER_IN' },
        { counterpart: edge.transactionKey, type: 'TRANSFER_OUT' },
      ]);
    });

    it('dissolves a stored pair whose other half is dated far outside the range, and gives both their types back', async () => {
      const ctx = await household();
      const out = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' });
      await reconcile(ctx.household.tenant.tenantKey);
      const em = db.em();
      const moved = await em.findOneOrFail(Transaction, { transactionKey: into.transactionKey }, { filters: false });
      moved.transactionDate = day('2026-09-30');
      const voided = await em.findOneOrFail(Transaction, { transactionKey: out.transactionKey }, { filters: false });
      voided.transactionStatusKey = ctx.household.statuses.EXPIRED;
      await em.flush();

      const result = await rematch(ctx.household.tenant.tenantKey, '2026-07-03');

      expect(result).toMatchObject({ pairsDissolved: 1 });
      expect(await stored(out, into)).toEqual([{ counterpart: null, type: 'PAYMENT' }, { counterpart: null, type: 'DEPOSIT' }]);
    });

    it('covers several edited dates far apart in one run, each with its own window', async () => {
      const ctx = await household();
      const julyOut = await row(ctx, { account: ctx.current, amount: -20, date: '2026-07-03' });
      const julyIn = await row(ctx, { account: ctx.savings, amount: 20, date: '2026-07-04' });
      const augustOut = await row(ctx, { account: ctx.current, amount: -30, date: '2026-08-01' });
      const augustIn = await row(ctx, { account: ctx.savings, amount: 30, date: '2026-08-01' });
      const decemberOut = await row(ctx, { account: ctx.current, amount: -40, date: '2026-12-01' });
      const decemberIn = await row(ctx, { account: ctx.savings, amount: 40, date: '2026-12-02' });

      await rematch(ctx.household.tenant.tenantKey, '2026-12-01', '2026-07-03');

      expect((await stored(julyOut, julyIn, augustOut, augustIn, decemberOut, decemberIn)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN', 'PAYMENT', 'DEPOSIT', 'TRANSFER_OUT', 'TRANSFER_IN']);
    });

    /** Moves a row to another date in storage (as a bank's later sync may) and re-runs matching over its old and new day. */
    async function moveDate(ctx: Awaited<ReturnType<typeof household>>, transaction: Transaction, from: string, to: string) {
      const em = db.em();
      const moved = await em.findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false });
      moved.transactionDate = day(to);
      await em.flush();
      return rematch(ctx.household.tenant.tenantKey, from, to);
    }

    it('dissolves a pair it made once one side\'s date moves beyond the matching window, and matches both rows again', async () => {
      const ctx = await household();
      const third = await addAccount(ctx.em, ctx.household, { name: 'Joint' });
      const out = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' });
      // Where the moved row now belongs: the same amount leaving another account the day after.
      const later = await row(ctx, { account: third, amount: -80, date: '2026-07-21' });
      await reconcile(ctx.household.tenant.tenantKey);
      expect((await stored(out, into)).map((r) => r.counterpart)).toEqual([into.transactionKey, out.transactionKey]);

      const result = await moveDate(ctx, into, '2026-07-03', '2026-07-20');

      expect(result).toMatchObject({ pairsDissolved: 1, pairsMatched: 1 });
      expect(await stored(out, into, later)).toEqual([
        { counterpart: null, type: 'PAYMENT' },
        { counterpart: later.transactionKey, type: 'TRANSFER_IN' },
        { counterpart: into.transactionKey, type: 'TRANSFER_OUT' },
      ]);
    });

    it('keeps a pair with a side whose type a person set when its dates drift apart without a person editing them', async () => {
      const ctx = await household();
      const manualOut = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const into = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' });
      const out = await row(ctx, { account: ctx.current, amount: -90, date: '2026-08-03' });
      const markedIn = await row(ctx, { account: ctx.savings, amount: 90, date: '2026-08-03', type: 'TRANSFER_IN' });
      ctx.em.create(TransactionAuditLog, { actorType: TransactionAuditActorType.USER, appuserKey: ctx.household.appuser, changes: { transactionTypeKey: { from: 'DEPOSIT', to: 'TRANSFER_IN' } }, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: ctx.household.tenant, transactionKey: markedIn }, { partial: true });
      await ctx.em.flush();
      await reconcile(ctx.household.tenant.tenantKey);

      const first = await moveDate(ctx, manualOut, '2026-07-03', '2026-07-25');
      const second = await moveDate(ctx, out, '2026-08-03', '2026-08-20');

      expect(first).toMatchObject({ pairsDissolved: 0 });
      expect(second).toMatchObject({ pairsDissolved: 0 });
      expect(await stored(manualOut, into, out, markedIn)).toEqual([
        { counterpart: into.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: manualOut.transactionKey, type: 'TRANSFER_IN' },
        { counterpart: markedIn.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: out.transactionKey, type: 'TRANSFER_IN' },
      ]);
    });

    it('remembers a person moving a pair apart when matching did not run after the edit', async () => {
      const ctx = await household();
      const out = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const into = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' });
      await reconcile(ctx.household.tenant.tenantKey);
      const em = db.em();
      const moved = await em.findOneOrFail(Transaction, { transactionKey: out.transactionKey }, { filters: false });
      moved.transactionDate = day('2026-07-25');
      em.create(TransactionAuditLog, {
        actorType: TransactionAuditActorType.USER, appuserKey: ctx.household.appuser,
        changes: { transactionDate: { from: day('2026-07-03').toISOString(), to: day('2026-07-25').toISOString() } },
        eventType: TransactionAuditEventType.USER_EDIT, tenantKey: ctx.household.tenant, transactionKey: moved,
      }, { partial: true });
      await em.flush();

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result.pairsDissolved).toBe(1);
      expect(await stored(out, into)).toEqual([{ counterpart: null, type: 'TRANSFER_OUT' }, { counterpart: null, type: 'DEPOSIT' }]);
    });

    it('does not apply an old date edit to a pair linked after that edit', async () => {
      const ctx = await household();
      const out = await row(ctx, { account: ctx.current, amount: -80, date: '2026-07-03', manual: true, type: 'TRANSFER_OUT' });
      const into = await row(ctx, { account: ctx.savings, amount: 80, date: '2026-07-03' });
      ctx.em.create(TransactionAuditLog, {
        actorType: TransactionAuditActorType.USER, appuserKey: ctx.household.appuser,
        changes: { transactionDate: { from: day('2026-06-01').toISOString(), to: day('2026-07-03').toISOString() } },
        eventType: TransactionAuditEventType.USER_EDIT, tenantKey: ctx.household.tenant, transactionKey: out,
      }, { partial: true });
      await ctx.em.flush();
      await reconcile(ctx.household.tenant.tenantKey);

      const result = await moveDate(ctx, into, '2026-07-03', '2026-07-25');

      expect(result?.pairsDissolved).toBe(0);
      expect((await stored(out, into)).map((row) => row.counterpart)).toEqual([into.transactionKey, out.transactionKey]);
    });

    it('judges the dates of a pair it made, or of one a person just moved a row of, in planning', () => {
      const base = { booked: true, currencyKey: 1, deleted: false, hidden: false, incomeCategory: null, privateTo: null, synced: true, transferRate: null, userTyped: false };
      const pairAt = (gap: number, outgoing: Partial<TransferRow> = {}) => planTransfers([
        { ...base, accountKey: 1, cents: -100, counterpartKey: 2, day: 10, transactionKey: 1, typeName: 'TRANSFER_OUT', ...outgoing },
        { ...base, accountKey: 2, cents: 100, counterpartKey: 1, day: 10 + gap, transactionKey: 2, typeName: 'TRANSFER_IN' },
      ]).pairsDissolved;

      expect(pairAt(3)).toBe(0);
      expect(pairAt(-3)).toBe(0);
      expect(pairAt(4)).toBe(1);
      expect(pairAt(-4)).toBe(1);
      expect(pairAt(4, { synced: false })).toBe(0);
      expect(pairAt(-40, { userTyped: true })).toBe(0);
      expect(pairAt(4, { dateEdited: true, synced: false })).toBe(1);
      expect(pairAt(3, { dateEdited: true, synced: false })).toBe(0);
    });

    it('reads one window further when a changeable row\'s closest match is frozen, and pairs them', async () => {
      const ctx = await household();
      const third = await addAccount(ctx.em, ctx.household, { name: 'Joint' });
      // A full run pairs the rent with the salary a day after it, the closer of the two.
      const salary = await row(ctx, { account: ctx.current, amount: 2000, date: '2026-07-08' });
      const rent = await row(ctx, { account: ctx.savings, amount: -2000, date: '2026-07-07' });
      const refund = await row(ctx, { account: third, amount: 2000, date: '2026-07-04' });
      await reconcile(ctx.household.tenant.tenantKey);
      expect((await stored(salary, rent)).map((r) => r.counterpart)).toEqual([rent.transactionKey, salary.transactionKey]);
      // The salary stops settling: its pair dissolves, and the rent's closest match is now the
      // incoming row three days before it, a window beyond the edited day and frozen.
      const em = db.em();
      (await em.findOneOrFail(Transaction, { transactionKey: salary.transactionKey }, { filters: false })).transactionStatusKey = ctx.household.statuses.EXPIRED;
      await em.flush();

      const result = await rematch(ctx.household.tenant.tenantKey, '2026-07-08');

      expect(result).toMatchObject({ pairsDissolved: 1, pairsMatched: 1 });
      // What a full run over the whole history would make.
      expect(await stored(salary, rent, refund)).toEqual([
        { counterpart: null, type: 'DEPOSIT' },
        { counterpart: refund.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: rent.transactionKey, type: 'TRANSFER_IN' },
      ]);
      expect(await reconcile(ctx.household.tenant.tenantKey)).toMatchObject({ rowsChanged: 0 });
    });

    it('freezes rows outside the window in planning: they block a pair but never change', () => {
      const base = { booked: true, counterpartKey: null, currencyKey: 1, deleted: false, hidden: false, incomeCategory: null, privateTo: null, synced: true, transferRate: null, userTyped: false };
      const rows: TransferRow[] = [
        { ...base, accountKey: 1, cents: -100, day: 3, transactionKey: 1, typeName: 'PAYMENT' },
        { ...base, accountKey: 2, cents: 100, day: 6, transactionKey: 2, typeName: 'DEPOSIT' },
        { ...base, accountKey: 3, cents: -100, day: 8, frozen: true, transactionKey: 3, typeName: 'PAYMENT' },
        { ...base, accountKey: 3, cents: 999, day: 8, frozen: true, transactionKey: 4, typeName: 'TRANSFER_IN' },
      ];

      // Row 2's closest match is frozen row 3: a run would read further before giving up on it.
      expect(planTransfers(rows)).toEqual({ changes: [], pairsDissolved: 0, pairsMatched: 0, waitsOnFrozen: true });
    });
  });

  /*
   * A pair re-types both rows as transfers. A shared row must never become a transfer into an
   * account only one member can see: the other member would learn that a private account exists.
   */
  describe('account privacy', () => {
    async function twoMembers() {
      const ctx = await household();
      const partner = await addPartner(ctx.em, ctx.household);
      return { ...ctx, partner };
    }

    it('never pairs a shared-account row with a partner\'s private-account row, in either direction', async () => {
      const ctx = await twoMembers();
      const partnersPrivate = await addAccount(ctx.em, ctx.household, { isPrivate: true, name: "Partner's private", owner: ctx.partner });
      // Money out of a shared account into the partner's private one.
      const sharedOut = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const privateIn = await row(ctx, { account: partnersPrivate, amount: 100, appuser: ctx.partner, date: '2026-07-03' });
      // Money out of the partner's private account into a shared one.
      const privateOut = await row(ctx, { account: partnersPrivate, amount: -200, appuser: ctx.partner, date: '2026-07-10' });
      const sharedIn = await row(ctx, { account: ctx.savings, amount: 200, date: '2026-07-10' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(sharedOut, privateIn, privateOut, sharedIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'PAYMENT', 'DEPOSIT']);
    });

    it('never pairs a shared-account row with the owner\'s own private-account row', async () => {
      // The owner sees both accounts; the partner sees only the shared one.
      const ctx = await twoMembers();
      const ownPrivate = await addAccount(ctx.em, ctx.household, { isPrivate: true, name: 'My private' });
      const sharedOut = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const privateIn = await row(ctx, { account: ownPrivate, amount: 100, date: '2026-07-03' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(sharedOut, privateIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('pairs two shared accounts and two private accounts of the same member', async () => {
      const ctx = await twoMembers();
      const partnerFirst = await addAccount(ctx.em, ctx.household, { isPrivate: true, name: 'Partner first', owner: ctx.partner });
      const partnerSecond = await addAccount(ctx.em, ctx.household, { isPrivate: true, name: 'Partner second', owner: ctx.partner });
      const sharedOut = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const sharedIn = await row(ctx, { account: ctx.savings, amount: 100, date: '2026-07-03' });
      const privateOut = await row(ctx, { account: partnerFirst, amount: -50, appuser: ctx.partner, date: '2026-07-05' });
      const privateIn = await row(ctx, { account: partnerSecond, amount: 50, appuser: ctx.partner, date: '2026-07-05' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect(await stored(sharedOut, sharedIn, privateOut, privateIn)).toEqual([
        { counterpart: sharedIn.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: sharedOut.transactionKey, type: 'TRANSFER_IN' },
        { counterpart: privateIn.transactionKey, type: 'TRANSFER_OUT' },
        { counterpart: privateOut.transactionKey, type: 'TRANSFER_IN' },
      ]);
    });

    it('never pairs two private accounts no active member sees, and ends such a pair already stored', () => {
      // `''`: the account's owner and everyone it is shared with have left the household.
      const base = { booked: true, currencyKey: 1, deleted: false, hidden: false, incomeCategory: null, privateTo: '', synced: true, transferRate: null, userTyped: false };
      const rows: TransferRow[] = [
        { ...base, accountKey: 1, cents: -10_000, counterpartKey: null, day: 3, transactionKey: 1, typeName: 'PAYMENT' },
        { ...base, accountKey: 2, cents: 10_000, counterpartKey: null, day: 3, transactionKey: 2, typeName: 'DEPOSIT' },
        { ...base, accountKey: 1, cents: -5_000, counterpartKey: 4, day: 9, transactionKey: 3, typeName: 'TRANSFER_OUT' },
        { ...base, accountKey: 2, cents: 5_000, counterpartKey: 3, day: 9, transactionKey: 4, typeName: 'TRANSFER_IN' },
      ];

      const plan = planTransfers(rows);

      expect(plan.pairsMatched).toBe(0);
      expect(plan.changes.map((change) => [change.transactionKey, change.typeName.to, change.counterpartKey.to])).toEqual([[3, 'PAYMENT', null], [4, 'DEPOSIT', null]]);
    });

    it('dissolves a stored pair that spans a shared and a private account, leaving the shared side a payment', async () => {
      const ctx = await twoMembers();
      const partnersPrivate = await addAccount(ctx.em, ctx.household, { isPrivate: true, name: "Partner's private", owner: ctx.partner });
      const out = await row(ctx, { account: ctx.current, amount: -300, date: '2026-07-03' });
      const into = await row(ctx, { account: partnersPrivate, amount: 300, appuser: ctx.partner, date: '2026-07-03' });
      // A pair an earlier run made before the account became private.
      out.transactionTypeKey = ctx.types.TRANSFER_OUT;
      into.transactionTypeKey = ctx.types.TRANSFER_IN;
      out.transferCounterpartKey = into;
      into.transferCounterpartKey = out;
      await ctx.em.flush();

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result.pairsDissolved).toBe(1);
      expect(await stored(out, into)).toEqual([{ counterpart: null, type: 'PAYMENT' }, { counterpart: null, type: 'DEPOSIT' }]);
      // What the member who does not own the private account sees: the shared row, now a plain
      // payment, and neither the private row nor a link to it.
      const asOtherMember = db.em();
      setTenantContext(asOtherMember, { appuserKey: ctx.household.appuser.appuserKey, tenantKey: ctx.household.tenant.tenantKey });
      const visible = await asOtherMember.findOneOrFail(Transaction, { transactionKey: out.transactionKey }, { populate: ['transactionTypeKey'] });
      expect(visible.transactionTypeKey?.name).toBe('PAYMENT');
      expect(visible.transferCounterpartKey).toBeNull();
      await expect(asOtherMember.findOne(Transaction, { transactionKey: into.transactionKey })).resolves.toBeNull();
    });
  });

  /*
   * Money sent from a EUR account to a USD account leaves as one amount and arrives as another. The
   * two halves pair when the outgoing amount, converted at the stored rate for its day, lands within
   * the tolerance of the incoming amount (2 percent unless TRANSFER_MATCH_FX_TOLERANCE says
   * otherwise), on two accounts the same people can see.
   */
  describe('across currencies', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    async function multiCurrencyHousehold() {
      const ctx = await household();
      const usd = await currencyFor(ctx.em, 'USD');
      const dollars = await addAccount(ctx.em, ctx.household, { currency: usd, name: 'Dollars' });
      return { ...ctx, dollars, eur: ctx.household.currency, usd };
    }

    /** A stored rate: one `from` buys `rate` of `to`, published on `date`. */
    async function rate(ctx: Awaited<ReturnType<typeof multiCurrencyHousehold>>, date: string, value: number, from = ctx.eur, to = ctx.usd) {
      ctx.em.create(ExchangeRate, { date: day(date), fromCurrency: from, rate: value, toCurrency: to }, { partial: true });
      await ctx.em.flush();
    }

    /** Type, counterpart and stored implied rate of each row, read fresh. */
    async function storedWithRate(...rows: Transaction[]) {
      const found = await db.em().find(Transaction, { transactionKey: { $in: rows.map((r) => r.transactionKey) } }, { filters: false, populate: ['transactionTypeKey'] });
      const byKey = new Map(found.map((t) => [t.transactionKey, t]));
      return rows.map((r) => {
        const t = byKey.get(r.transactionKey);
        return { counterpart: t?.transferCounterpartKey?.transactionKey ?? null, rate: t?.transferExchangeRate ?? null, type: t?.transactionTypeKey?.name };
      });
    }

    it('pairs EUR 100 out with USD 108 in a day later at that day\'s rate of 1.08, and stores the implied rate on both rows', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-03', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-04' });

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result).toMatchObject({ pairsMatched: 1 });
      expect(await storedWithRate(out, into)).toEqual([
        { counterpart: into.transactionKey, rate: 1.08, type: 'TRANSFER_OUT' },
        { counterpart: out.transactionKey, rate: 1.08, type: 'TRANSFER_IN' },
      ]);
    });

    it('pairs at a rate the household set itself, and never at one another household set', async () => {
      const ctx = await multiCurrencyHousehold();
      ctx.em.create(ExchangeRateOverride, { date: day('2026-07-03'), fromCurrency: ctx.eur, rate: 1.08, tenantKey: ctx.household.tenant, toCurrency: ctx.usd }, { partial: true });
      await ctx.em.flush();
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-04' });
      const neighbour = await multiCurrencyHousehold();
      const theirOut = await row(neighbour, { account: neighbour.current, amount: -100, date: '2026-07-03' });
      const theirIn = await row(neighbour, { account: neighbour.dollars, amount: 108, date: '2026-07-04' });

      await reconcile(ctx.household.tenant.tenantKey);
      await reconcile(neighbour.household.tenant.tenantKey);

      expect(await storedWithRate(out, into)).toEqual([
        { counterpart: into.transactionKey, rate: 1.08, type: 'TRANSFER_OUT' },
        { counterpart: out.transactionKey, rate: 1.08, type: 'TRANSFER_IN' },
      ]);
      expect((await stored(theirOut, theirIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('pairs a transfer a bank spread or fee moved within the tolerance, and not one moved beyond it', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      // 100 EUR is 108 USD; 106.50 arrived (1.4 percent off).
      const spreadOut = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-01' });
      const spreadIn = await row(ctx, { account: ctx.dollars, amount: 106.5, date: '2026-07-01' });
      // 101 EUR left, 1 of it a fee: 109.08 USD at the rate, 108 arrived (1 percent off).
      const feeOut = await row(ctx, { account: ctx.current, amount: -101, date: '2026-07-10' });
      const feeIn = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-11' });
      // 200 EUR is 216 USD; 210 arrived (2.9 percent off): not the same money.
      const farOut = await row(ctx, { account: ctx.current, amount: -200, date: '2026-07-20' });
      const farIn = await row(ctx, { account: ctx.dollars, amount: 210, date: '2026-07-20' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(spreadOut, spreadIn, feeOut, feeIn, farOut, farIn)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'TRANSFER_IN', 'PAYMENT', 'DEPOSIT']);
      expect((await storedWithRate(spreadIn))[0]?.rate).toBe(1.065);
    });

    it('takes the tolerance from TRANSFER_MATCH_FX_TOLERANCE', async () => {
      vi.stubEnv('TRANSFER_MATCH_FX_TOLERANCE', '0.005');
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-01' });
      const into = await row(ctx, { account: ctx.dollars, amount: 106.5, date: '2026-07-01' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('leaves the pair unpaired when no rate is stored for the day, never assuming one', async () => {
      const ctx = await multiCurrencyHousehold();
      // Only a rate published after the transfer, and one for the opposite direction's currency
      // pair: neither converts EUR to USD on 3 July.
      await rate(ctx, '2026-07-06', 1.08);
      await rate(ctx, '2026-07-01', 0.925, ctx.usd, ctx.eur);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-04' });
      // Same digits, no rate at all: a 1.0 fallback would pair these.
      const sameDigitsOut = await row(ctx, { account: ctx.current, amount: -50, date: '2026-07-03' });
      const sameDigitsIn = await row(ctx, { account: ctx.dollars, amount: 50, date: '2026-07-03' });

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result).toMatchObject({ pairsMatched: 0, rowsChanged: 0 });
      expect((await stored(out, into, sameDigitsOut, sameDigitsIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'PAYMENT', 'DEPOSIT']);
    });

    it('pairs at the latest earlier rate, however old (a provisional rate)', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-06-01', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-03' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('never pairs into a partner\'s private account, nor a shared account with a private one', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const partner = await addPartner(ctx.em, ctx.household);
      const partnersPrivate = await addAccount(ctx.em, ctx.household, { currency: ctx.usd, isPrivate: true, name: 'Partner dollars', owner: partner });
      const ownPrivate = await addAccount(ctx.em, ctx.household, { currency: ctx.usd, isPrivate: true, name: 'My dollars' });
      const toPartner = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-01' });
      const partnerIn = await row(ctx, { account: partnersPrivate, amount: 108, appuser: partner, date: '2026-07-01' });
      // The partner sees the shared EUR account but not the private USD one.
      const toOwnPrivate = await row(ctx, { account: ctx.current, amount: -200, date: '2026-07-10' });
      const ownPrivateIn = await row(ctx, { account: ownPrivate, amount: 216, date: '2026-07-10' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(toPartner, partnerIn, toOwnPrivate, ownPrivateIn)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'PAYMENT', 'DEPOSIT']);
    });

    it('pairs two private accounts of the same member', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const privateEuros = await addAccount(ctx.em, ctx.household, { isPrivate: true, name: 'My euros' });
      const privateDollars = await addAccount(ctx.em, ctx.household, { currency: ctx.usd, isPrivate: true, name: 'My dollars' });
      const out = await row(ctx, { account: privateEuros, amount: -100, date: '2026-07-01' });
      const into = await row(ctx, { account: privateDollars, amount: 108, date: '2026-07-01' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('never pairs rows of two different households', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const other = await seedHousehold(ctx.em);
      const theirDollars = await addAccount(ctx.em, other, { currency: ctx.usd });
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-01' });
      const into = await row(ctx, { account: theirDollars, amount: 108, date: '2026-07-01' }, other);

      await reconcile(ctx.household.tenant.tenantKey);
      await reconcile(other.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('leaves ambiguous candidates unpaired: two incoming rows within the tolerance, equally close', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const moreDollars = await addAccount(ctx.em, ctx.household, { currency: ctx.usd, name: 'More dollars' });
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-01' });
      const a = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-02' });
      const b = await row(ctx, { account: moreDollars, amount: 107, date: '2026-07-02' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, a, b)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT', 'DEPOSIT']);
    });

    it('never pairs outside the matching window', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-01' });
      const into = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-05' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect((await stored(out, into)).map((r) => r.type)).toEqual(['PAYMENT', 'DEPOSIT']);
    });

    it('keeps an exact same-currency match ahead of a cross-currency one', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-01', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const euros = await row(ctx, { account: ctx.savings, amount: 100, date: '2026-07-04' });
      const dollars = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-04' });

      await reconcile(ctx.household.tenant.tenantKey);

      expect(await storedWithRate(out, euros, dollars)).toEqual([
        { counterpart: euros.transactionKey, rate: null, type: 'TRANSFER_OUT' },
        { counterpart: out.transactionKey, rate: null, type: 'TRANSFER_IN' },
        { counterpart: null, rate: null, type: 'DEPOSIT' },
      ]);
    });

    it('is idempotent: a second run keeps the pair and writes nothing', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-03', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.dollars, amount: 107.2, date: '2026-07-04' });
      await reconcile(ctx.household.tenant.tenantKey);
      const auditRows = await db.em().count(TransactionAuditLog, {});

      const second = await reconcile(ctx.household.tenant.tenantKey);

      expect(second).toMatchObject({ pairsDissolved: 0, pairsMatched: 0, rowsChanged: 0 });
      expect(await db.em().count(TransactionAuditLog, {})).toBe(auditRows);
      expect((await storedWithRate(out, into)).map((r) => [r.type, r.rate])).toEqual([['TRANSFER_OUT', 1.072], ['TRANSFER_IN', 1.072]]);
    });

    it('dissolves a cross-currency pair once an amount moves beyond the tolerance', async () => {
      const ctx = await multiCurrencyHousehold();
      await rate(ctx, '2026-07-03', 1.08);
      const out = await row(ctx, { account: ctx.current, amount: -100, date: '2026-07-03' });
      const into = await row(ctx, { account: ctx.dollars, amount: 108, date: '2026-07-03' });
      await reconcile(ctx.household.tenant.tenantKey);
      const em = db.em();
      const resettled = await em.findOneOrFail(Transaction, { transactionKey: into.transactionKey });
      resettled.settlementAmount = 90;
      await em.flush();

      const result = await reconcile(ctx.household.tenant.tenantKey);

      expect(result.pairsDissolved).toBe(1);
      expect(await storedWithRate(out, into)).toEqual([{ counterpart: null, rate: null, type: 'PAYMENT' }, { counterpart: null, rate: null, type: 'DEPOSIT' }]);
    });

    it('accepts a difference of exactly the tolerance and nothing more', () => {
      const base = { booked: true, counterpartKey: null, deleted: false, hidden: false, incomeCategory: null, privateTo: null, synced: true, transferRate: null, userTyped: false };
      const rows: TransferRow[] = [
        { ...base, accountKey: 1, cents: -10_000, currencyKey: 1, day: 3, transactionKey: 1, typeName: 'PAYMENT' },
        // 100.00 at 1.02 is 102.00, exactly 2 percent of the 100.00 that arrived.
        { ...base, accountKey: 2, cents: 10_000, currencyKey: 2, day: 3, transactionKey: 2, typeName: 'DEPOSIT' },
        { ...base, accountKey: 1, cents: -20_000, currencyKey: 1, day: 10, transactionKey: 3, typeName: 'PAYMENT' },
        // 200.00 at 1.02 is 204.00, 4.01 away from 199.99: just over 2 percent of it.
        { ...base, accountKey: 2, cents: 19_999, currencyKey: 2, day: 10, transactionKey: 4, typeName: 'DEPOSIT' },
      ];

      const plan = planTransfers(rows, { fxTolerance: 0.02, rateOn: () => 1.02 });

      expect(plan.changes.map((change) => [change.transactionKey, change.counterpartKey.to])).toEqual([[1, 2], [2, 1]]);
    });
  });
});
