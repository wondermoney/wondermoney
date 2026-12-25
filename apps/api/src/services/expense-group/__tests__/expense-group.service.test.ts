import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addAccount, addCategory, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import type { Category } from '@entity/Category';
import { ExpenseGroup } from '@entity/ExpenseGroup';
import { ExpenseGroupExpense } from '@entity/ExpenseGroupExpense';
import { ExpenseGroupMember } from '@entity/ExpenseGroupMember';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import { getBudgetSpending } from '@service/budget/spending';
import { addExpenseGroupMember, createExpenseGroup, deleteExpenseGroup, deleteGroupSettlement, getExpenseGroup, getGroupBalances, getGroupExpense, listExpenseGroups, listGroupExpenses, listGroupSettlements, recordGroupSettlement, removeExpenseGroupMember, shareGroupExpense, suggestSettlementTransactions, unshareGroupExpense } from '@service/expense-group/expense-group.service';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { getSpendingByCategoryReport } from '@service/reports/spendingByCategory.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';
import { listTransactions } from '@service/transaction/transaction-list.service';
import { linkReimbursement, suggestReimbursementCounterparts } from '@service/transaction/transaction-reimbursement.service';
import { removeTransactionSplits, setTransactionSplits } from '@service/transaction/transaction-split.service';
import { getTransactionTotals } from '@service/transaction/transaction-totals';
import { applyUserCategorization } from '@service/transaction/user-categorization.service';
import { reportFiltersSchema } from '@validators/reports';

/*
 * Expense groups on top of split transactions: each person's share is a split line, the household
 * counts only its own people's shares, settlements move balances and (when linked) take the money
 * back out of income, and nothing is counted twice with reimbursements. Groups never cross
 * households, and an expense on a private account stays its owner's.
 */
describe('expense groups', () => {
  const db = useTestDatabase();
  const JULY_1 = new Date('2026-07-01T12:00:00Z');
  const JULY_10 = new Date('2026-07-10T12:00:00Z');
  const JULY_15 = new Date('2026-07-15T12:00:00Z');
  const RANGE = { fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' };

  const actorOf = (household: Household) => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const food = await addCategory(em, household, 'Food');
    const restaurants = await addCategory(em, household, 'Restaurants', food);
    const travel = await addCategory(em, household, 'Travel', food);
    await addTransaction(em, household, { amount: 500, date: JULY_1, status: 'BOOKED' });
    const group = await createExpenseGroup(db.em(), actorOf(household), { currencyCode: 'EUR', members: [{ email: 'alice@example.test', name: 'Alice' }, { name: 'Bob' }], name: 'Lisbon trip' });
    const [you, alice, bob] = group.members;
    return { alice: alice!, bob: bob!, group, household, restaurants, travel, you: you! };
  }

  /** Category spending (the report), income and expenses (cash flow), budget spending and the SQL total for July. */
  async function totals(household: Household, budgeted: Category[] = []) {
    const input = { filters: reportFiltersSchema.parse(RANGE), tenant: household.tenant, user: household.appuser };
    const byCategory = Object.fromEntries((await getSpendingByCategoryReport(input)).data.map((row) => [row.name, row.totalAmount]));
    const [month] = (await getCashflowReport(input)).data;
    let budget: Record<string, number> = {};
    if (budgeted.length > 0) {
      const em = db.em();
      const created = em.create(Budget, { appuserKey: household.appuser, currencyKey: household.currency, name: `Budget ${Math.random()}`, numAdults: 1, numDependents: 0, tenantKey: household.tenant }, { partial: true });
      const templates = budgeted.map((category) => em.create(BudgetTemplateCategory, { amountBudgeted: 100, budgetKey: created, categoryKey: category, month: 7, year: 2026 }, { partial: true }));
      await em.flush();
      const accounts = await db.em().find(Account, { tenantKey: household.tenant }, { filters: false });
      const { categories } = await getBudgetSpending({ accountKeys: accounts.map((account) => account.accountKey), currency: { code: 'EUR', currencyKey: household.currency.currencyKey }, period: 'monthly', periodStartDay: 1, templateKeys: templates.map((template) => template.budgetTemplateCategoryKey), tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
      budget = Object.fromEntries(categories.filter((row) => row.child_category_name).map((row) => [row.child_category_name, row.category_amount]));
    }
    const sql = await getTransactionTotals(db.em(), {
      currency: { code: 'EUR', currencyKey: household.currency.currencyKey },
      lines: { spendingOnly: true },
      rows: { params: [household.tenant.tenantKey], sql: 't.tenant_key = ? and t.deleted_at is null' },
      tenantKey: household.tenant.tenantKey,
    });
    const total = sql.periods.get('')!;
    return { budget, byCategory, expenses: month?.expenses, income: month?.income, sqlIn: total.moneyIn, sqlOut: total.moneyOut };
  }

  async function code(promise: Promise<unknown>): Promise<string | undefined> {
    try {
      await promise;
      return undefined;
    } catch (error) {
      return `${(error as { status?: number }).status ?? '?'} ${(error as { code?: string }).code ?? ''}`.trim();
    }
  }

  const balanceOf = async (household: Household, groupKey: number, currency = 'EUR') => {
    const { currencies } = await getGroupBalances(db.em(), actorOf(household), groupKey);
    const entry = currencies.find((row) => row.currencyCode === currency);
    return Object.fromEntries((entry?.members ?? []).map((member) => [member.memberKey, member.balance]));
  };

  describe('groups and members', () => {
    it('creates a group with people who have no account, the creator first and marked as you', async () => {
      const { group, household } = await setup();
      expect(group.members.map((member) => ({ household: member.isHouseholdMember, name: member.name, you: member.isYou }))).toEqual([
        { household: true, name: expect.any(String), you: true },
        { household: false, name: 'Alice', you: false },
        { household: false, name: 'Bob', you: false },
      ]);
      expect((await listExpenseGroups(db.em(), actorOf(household))).map((row) => row.name)).toEqual(['Lisbon trip']);
    });

    it('links a household member, refuses someone of another household, and refuses removing someone with shares', async () => {
      const { alice, group, household } = await setup();
      const partner = await addPartner(db.em(), household);
      const stranger = await seedHousehold(db.em());
      const added = await addExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, { appuserKey: partner.appuserKey, name: '' });
      expect(added).toMatchObject({ isHouseholdMember: true, isYou: false });
      expect(await code(addExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, { appuserKey: stranger.appuser.appuserKey, name: 'X' }))).toBe('400 expense_group_member_invalid');
      expect(await code(addExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, { appuserKey: partner.appuserKey, name: 'Again' }))).toBe('400 expense_group_member_invalid');

      const dinner = await addTransaction(db.em(), household, { amount: -60, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: group.members[0]!.expenseGroupMemberKey, shares: [{ memberKey: alice.expenseGroupMemberKey }, { memberKey: added.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      expect(await code(removeExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, alice.expenseGroupMemberKey))).toBe('409 expense_group_member_in_use');
      expect(await code(deleteExpenseGroup(db.em(), actorOf(household), group.expenseGroupKey))).toBe('409 expense_group_not_empty');
    });

    it('deletes an empty group', async () => {
      const { bob, group, household } = await setup();
      await removeExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, bob.expenseGroupMemberKey);
      expect((await getExpenseGroup(db.em(), actorOf(household), group.expenseGroupKey)).members).toHaveLength(2);
      await deleteExpenseGroup(db.em(), actorOf(household), group.expenseGroupKey);
      expect(await listExpenseGroups(db.em(), actorOf(household))).toEqual([]);
    });
  });

  describe('sharing and the household totals', () => {
    it('sends an account stored with a blank name with no name on a shared expense', async () => {
      const { alice, group, household, you } = await setup();
      const blank = await addAccount(db.em(), household, { name: '   ' });
      const dinner = await addTransaction(db.em(), household, { account: blank, amount: -60, date: JULY_10, status: 'BOOKED' });

      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      const expenses = await listGroupExpenses(db.em(), actorOf(household), group.expenseGroupKey);

      expect(expenses.map((expense) => expense.transaction.accountName)).toEqual([null]);
    });

    it('a 60 dinner shared three ways counts 20 in every total, and the others owe the payer', async () => {
      const { alice, bob, group, household, restaurants, you } = await setup();
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      expect(await totals(household, [restaurants])).toEqual({ budget: { Restaurants: 60 }, byCategory: { Restaurants: 60 }, expenses: 60, income: 500, sqlIn: 500, sqlOut: 60 });

      const shared = await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, {
        method: 'equal',
        paidByMemberKey: you.expenseGroupMemberKey,
        shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }, { memberKey: bob.expenseGroupMemberKey }],
        transactionKey: dinner.transactionKey,
      });

      expect(shared.shares.map((share) => share.amount)).toEqual([-20, -20, -20]);
      expect(shared.categoryKey).toBe(restaurants.categoryKey);
      expect(await totals(household, [restaurants])).toEqual({ budget: { Restaurants: 20 }, byCategory: { Restaurants: 20 }, expenses: 20, income: 500, sqlIn: 500, sqlOut: 20 });
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({ [alice.expenseGroupMemberKey]: -20, [bob.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 40 });
      expect((await getExpenseGroup(db.em(), actorOf(household), group.expenseGroupKey)).yourBalances).toEqual([{ amount: 40, currencyCode: 'EUR' }]);
    });

    it('counts every household member\'s share once: a member\'s spending equals the sum of their shares', async () => {
      const { alice, group, household, restaurants, travel, you } = await setup();
      const partner = await addPartner(db.em(), household);
      const partnerMember = await addExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, { appuserKey: partner.appuserKey, name: 'Partner' });
      const hotel = await addTransaction(db.em(), household, { amount: -300, category: travel, date: JULY_10, status: 'BOOKED' });
      const dinner = await addTransaction(db.em(), household, { amount: -90, category: restaurants, date: JULY_10, status: 'BOOKED' });

      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'amounts', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ amount: 120, memberKey: you.expenseGroupMemberKey }, { amount: 100, memberKey: partnerMember.expenseGroupMemberKey }, { amount: 80, memberKey: alice.expenseGroupMemberKey }], transactionKey: hotel.transactionKey });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'percentages', paidByMemberKey: partnerMember.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey, percentage: 50 }, { memberKey: alice.expenseGroupMemberKey, percentage: 50 }], transactionKey: dinner.transactionKey });

      // The household's spending is its members' shares: 120 + 100 at the hotel, 45 at dinner.
      expect(await totals(household, [restaurants, travel])).toEqual({ budget: { Restaurants: 45, Travel: 220 }, byCategory: { Restaurants: 45, Travel: 220 }, expenses: 265, income: 500, sqlIn: 500, sqlOut: 265 });
      const expenses = await listGroupExpenses(db.em(), actorOf(household), group.expenseGroupKey);
      const householdShares = expenses.flatMap((expense) => expense.shares).filter((share) => share.expenseGroupMemberKey !== alice.expenseGroupMemberKey);
      expect(householdShares.reduce((sum, share) => sum - share.amount, 0)).toBe(265);
    });

    it('keeps the transaction\'s one "Spent by": the member filter keeps it whole, at the household\'s shares', async () => {
      const { alice, group, household, restaurants, you } = await setup();
      const partner = await addPartner(db.em(), household);
      const partnerMember = await addExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, { appuserKey: partner.appuserKey, name: 'Partner' });
      const dinner = await addTransaction(db.em(), household, { amount: -90, category: restaurants, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: partnerMember.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      const byMember = async (memberKeys: string[]) => {
        const input = { filters: reportFiltersSchema.parse({ ...RANGE, memberKeys }), tenant: household.tenant, user: household.appuser };
        return Object.fromEntries((await getSpendingByCategoryReport(input)).data.map((row) => [row.name, row.totalAmount]));
      };

      // The dinner is the payer's (its account's owner): both household shares count under them, none under the partner.
      expect(await byMember([String(household.appuser.appuserKey)])).toEqual({ Restaurants: 60 });
      expect((await byMember([String(partner.appuserKey)]))['Restaurants'] ?? 0).toBe(0);
    });

    it('an expense shared only by others counts nothing for the household', async () => {
      const { alice, bob, group, household, restaurants, you } = await setup();
      const gift = await addTransaction(db.em(), household, { amount: -40, category: restaurants, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: alice.expenseGroupMemberKey }, { memberKey: bob.expenseGroupMemberKey }], transactionKey: gift.transactionKey });
      const after = await totals(household, [restaurants]);
      expect(after).toMatchObject({ budget: { Restaurants: 0 }, income: 500, sqlOut: 0 });
      expect(after.expenses ?? 0).toBe(0);
      expect(after.byCategory['Restaurants'] ?? 0).toBe(0);
    });

    it('re-sharing replaces the shares, and unsharing restores the whole amount in one category', async () => {
      const { alice, group, household, restaurants, you } = await setup();
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      const actor = actorOf(household);
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'amounts', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ amount: 45, memberKey: you.expenseGroupMemberKey }, { amount: 15, memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      expect((await getGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey)).splitMethod).toBe('amounts');
      expect((await totals(household)).byCategory).toEqual({ Restaurants: 45 });

      await unshareGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey);
      expect((await totals(household)).byCategory).toEqual({ Restaurants: 60 });
      expect(await listGroupExpenses(db.em(), actor, group.expenseGroupKey)).toEqual([]);
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({});
    });

    it('sharing a transaction reviews it, and its history says so', async () => {
      const { alice, group, household, restaurants, you } = await setup();
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });

      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });

      expect((await db.em().findOneOrFail(Transaction, { transactionKey: dinner.transactionKey }, { filters: false })).reviewed).toBe(true);
      const history = await db.em().find(TransactionAuditLog, { source: 'expense-group-shares', transactionKey: { transactionKey: dinner.transactionKey } }, { filters: false });
      expect(history.map((entry) => entry.changes?.['reviewed'])).toEqual([{ from: false, to: true }]);
    });

    it('keeps the group\'s split away from plain split edits, and moves every share on a category change', async () => {
      const { alice, group, household, restaurants, travel, you } = await setup();
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      const actor = actorOf(household);
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });

      expect(await code(setTransactionSplits(db.em(), actor, dinner.transactionKey, [{ amount: -30, categoryKey: restaurants.categoryKey }, { amount: -30, categoryKey: travel.categoryKey }]))).toBe('409 transaction_in_expense_group');
      expect(await code(removeTransactionSplits(db.em(), actor, dinner.transactionKey))).toBe('409 transaction_in_expense_group');

      const em = db.em();
      const { Transaction } = await import('@entity/Transaction');
      const loaded = await em.findOneOrFail(Transaction, { transactionKey: dinner.transactionKey }, { filters: false, populate: ['appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] });
      await applyUserCategorization(em, { actor: household.appuser, category: travel, transactions: [loaded] });
      expect((await totals(household)).byCategory).toEqual({ Travel: 30 });
      expect((await getGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey)).categoryKey).toBe(travel.categoryKey);
    });

    it('follows a later amount change: shares rescale, and a split that cannot be kept leaves the group', async () => {
      const { alice, group, household, restaurants, you } = await setup();
      const { Transaction } = await import('@entity/Transaction');
      const { TransactionAuditActorType } = await import('@entity/TransactionAuditLog');
      const { reconcileSplitsWithAmount } = await import('@service/transaction/transaction-split.service');
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      const change = async (amount: number) => {
        const em = db.em();
        const row = await em.findOneOrFail(Transaction, { transactionKey: dinner.transactionKey }, { filters: false });
        row.settlementAmount = amount;
        row.appuserSettlementAmount = amount;
        await em.flush();
        return reconcileSplitsWithAmount(em, row, { actorType: TransactionAuditActorType.SYNC, source: 'test' });
      };

      expect(await change(-70)).toBe('rescaled');
      expect(await balanceOf(household, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: -35, [you.expenseGroupMemberKey]: 35 });
      expect((await totals(household)).byCategory).toEqual({ Restaurants: 35 });

      expect(await change(10)).toBe('removed');
      expect(await listGroupExpenses(db.em(), actorOf(household), group.expenseGroupKey)).toEqual([]);
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({});
    });

    describe.each([
      { code: 'JPY', rescaled: [-668, -666, -666], shares: [-334, -333, -333], total: -1000, total2: -2000 },
      { code: 'EUR', rescaled: [-20.01, -20, -20], shares: [-10, -10, -10], total: -30, total2: -60.01 },
      { code: 'KWD', rescaled: [-6.668, -6.666, -6.666], shares: [-3.334, -3.333, -3.333], total: -10, total2: -20 },
    ])('in $code', ({ code: currencyCode, rescaled, shares, total, total2 }) => {
      async function shared(stored?: number[]) {
        const context = await setup();
        const { alice, bob, group, household, you } = context;
        const currency = await currencyFor(db.em(), currencyCode);
        const account = await addAccount(db.em(), household, { currency, name: currencyCode });
        const expense = await addTransaction(db.em(), household, { account, amount: total, currency, date: JULY_10, status: 'BOOKED' });
        const input = { method: 'equal' as const, paidByMemberKey: you.expenseGroupMemberKey, shares: [you, alice, bob].map((member) => ({ memberKey: member.expenseGroupMemberKey })), transactionKey: expense.transactionKey };
        await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, input);
        if (stored) {
          const em = db.em();
          const lines = await em.find(TransactionSplit, { deletedAt: null, transactionKey: expense }, { filters: false, orderBy: { position: 'asc' } });
          lines.forEach((line, index) => { line.amount = stored[index]!; });
          await em.flush();
        }
        const read = async () => (await getGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, expense.transactionKey)).shares.map((share) => share.amount);
        return { ...context, expense, input, read };
      }

      it('stores shares in the smallest amount of the transaction\'s currency', async () => {
        const { read } = await shared();
        expect(await read()).toEqual(shares);
      });

      it('rescales shares in it when the amount changes, and leaves them alone when it does not', async () => {
        const { reconcileSplitsWithAmount } = await import('@service/transaction/transaction-split.service');
        const { TransactionAuditActorType } = await import('@entity/TransactionAuditLog');
        const { expense, read } = await shared();
        const reconcile = async (amount: number) => {
          const em = db.em();
          const row = await em.findOneOrFail(Transaction, { transactionKey: expense.transactionKey }, { filters: false });
          row.settlementAmount = amount;
          await em.flush();
          return reconcileSplitsWithAmount(em, row, { actorType: TransactionAuditActorType.SYNC, source: 'test' });
        };
        expect(await reconcile(total)).toBe('unchanged');
        expect(await read()).toEqual(shares);
        expect(await reconcile(total2)).toBe('rescaled');
        expect(await read()).toEqual(rescaled);
      });

      it('keeps shares stored to the cent as they are, and a debt settled to the cent settled', async () => {
        const third = [total + 2 * Number((-total / 3).toFixed(2)), Number((total / 3).toFixed(2)), Number((total / 3).toFixed(2))].map((value) => Number(value.toFixed(2)));
        const { alice, bob, expense, group, household, input, read, you } = await shared(third);
        const balances = async () => (await getGroupBalances(db.em(), actorOf(household), group.expenseGroupKey)).currencies.find((entry) => entry.currencyCode === currencyCode)!;
        expect(await read()).toEqual(third);
        const { payments } = await balances();
        expect(payments.map((payment) => payment.amount)).toEqual([-third[1]!, -third[2]!]);
        for (const member of [alice, bob]) {
          await recordGroupSettlement(db.em(), actorOf(household), group.expenseGroupKey, { amount: -third[1]!, currencyCode, fromMemberKey: member.expenseGroupMemberKey, settledOn: '2026-07-12', toMemberKey: you.expenseGroupMemberKey });
        }
        expect((await balances()).members.map((member) => member.balance)).toEqual([0, 0, 0]);
        expect((await balances()).payments).toEqual([]);

        // Saving the share again, with nothing changed, is what moves it to the currency's decimals.
        await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { ...input, transactionKey: expense.transactionKey });
        expect(await read()).toEqual(shares);
        // KWD's third decimal is money: three fils less were paid back than are owed.
        expect((await balances()).payments.map((payment) => payment.amount)).toEqual(currencyCode === 'KWD' ? [0.003, 0.003] : []);
      });
    });

    it.each([
      { change: -21, expected: [-2, -2, -2, -3, -3, -3, -3, -3], lines: Array.from({ length: 8 }, () => -2.5) },
      // Less than ¥1 is left for the second: to the cent, as before, rather than losing the split.
      { change: -40, expected: [-39.6, -0.4], lines: [-99, -1] },
    ])('keeps a yen expense in its group when a sync changes its amount to $change', async ({ change, expected, lines }) => {
      const { reconcileSplitsWithAmount } = await import('@service/transaction/transaction-split.service');
      const { TransactionAuditActorType } = await import('@entity/TransactionAuditLog');
      const { group, household, you } = await setup();
      const currency = await currencyFor(db.em(), 'JPY');
      const account = await addAccount(db.em(), household, { currency, name: 'Yen' });
      const expense = await addTransaction(db.em(), household, { account, amount: lines.reduce((sum, line) => sum + line, 0), currency, date: JULY_10, status: 'BOOKED' });
      const members = [you];
      while (members.length < lines.length) members.push(await addExpenseGroupMember(db.em(), actorOf(household), group.expenseGroupKey, { name: `Friend ${members.length}` }));
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'amounts', paidByMemberKey: you.expenseGroupMemberKey, shares: members.map((member, index) => ({ amount: -lines[index]!, memberKey: member.expenseGroupMemberKey })), transactionKey: expense.transactionKey });

      const em = db.em();
      const row = await em.findOneOrFail(Transaction, { transactionKey: expense.transactionKey }, { filters: false });
      row.settlementAmount = change;
      await em.flush();
      expect(await reconcileSplitsWithAmount(em, row, { actorType: TransactionAuditActorType.SYNC, source: 'test' })).toBe('rescaled');
      expect((await getGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, expense.transactionKey)).shares.map((share) => share.amount)).toEqual(expected);
    });

    it('keeps balances per currency', async () => {
      const { alice, group, household, you } = await setup();
      const usd = await currencyFor(db.em(), 'USD');
      const dollars = await addAccount(db.em(), household, { currency: usd, name: 'Dollars' });
      const taxi = await addTransaction(db.em(), household, { account: dollars, amount: -30, currency: usd, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: taxi.transactionKey });
      expect(await balanceOf(household, group.expenseGroupKey, 'USD')).toMatchObject({ [alice.expenseGroupMemberKey]: -15, [you.expenseGroupMemberKey]: 15 });
      expect(await balanceOf(household, group.expenseGroupKey, 'EUR')).toEqual({});
    });
  });

  describe('shared expenses that are gone', () => {
    async function sharedDinner(options: { privateAccount?: boolean } = {}) {
      const context = await setup();
      const { alice, group, household, restaurants, you } = context;
      const account = await addAccount(db.em(), household, { isPrivate: options.privateAccount ?? false, name: 'Dinners' });
      const dinner = await addTransaction(db.em(), household, { account, amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      const shares = [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }];
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares, transactionKey: dinner.transactionKey });
      return { ...context, account, dinner, shares };
    }
    type Shared = Awaited<ReturnType<typeof sharedDinner>>;

    const byPerson = async ({ dinner, household }: Shared) => {
      const em = db.em();
      const rows = await em.find(Transaction, { transactionKey: dinner.transactionKey }, { filters: false, populate: ['accountKey'] });
      await deleteTransactions(em, actorOf(household), rows);
    };
    const update = (transactionKey: number, data: Record<string, unknown>) => db.em().nativeUpdate(Transaction, { transactionKey }, data, { filters: false });
    const gone: [string, (context: Shared) => Promise<unknown>][] = [
      ['deleted by a person', byPerson],
      ['deleted before, its share left behind', ({ dinner }) => update(dinner.transactionKey, { deletedAt: new Date() })],
      ['retracted by the bank', ({ dinner, household }) => update(dinner.transactionKey, { transactionStatusKey: household.statuses.EXPIRED })],
      ['on a deleted account', ({ account }) => db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt: new Date() }, { filters: false })],
    ];

    it.each(gone)('one %s holds no one in the group, and the group can be deleted', async (_label, remove) => {
      const context = await sharedDinner();
      const { alice, group, household } = context;
      const actor = actorOf(household);
      expect(await code(removeExpenseGroupMember(db.em(), actor, group.expenseGroupKey, alice.expenseGroupMemberKey))).toBe('409 expense_group_member_in_use');

      await remove(context);

      expect(await listGroupExpenses(db.em(), actor, group.expenseGroupKey)).toEqual([]);
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({});
      expect(await code(removeExpenseGroupMember(db.em(), actor, group.expenseGroupKey, alice.expenseGroupMemberKey))).toBeUndefined();
      expect(await code(deleteExpenseGroup(db.em(), actor, group.expenseGroupKey))).toBeUndefined();
    });

    it('a person deleting a shared transaction takes its share with it', async () => {
      const context = await sharedDinner();
      await byPerson(context);
      const live = { deletedAt: null, transactionKey: context.dinner };
      expect(await db.em().count(ExpenseGroupExpense, live, { filters: false })).toBe(0);
      expect(await db.em().count(TransactionSplit, live, { filters: false })).toBe(0);
    });

    it('a hidden shared expense still counts, and still holds the group', async () => {
      const { alice, dinner, group, household, you } = await sharedDinner();
      await update(dinner.transactionKey, { hidden: true });
      const actor = actorOf(household);
      expect(await balanceOf(household, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: -30, [you.expenseGroupMemberKey]: 30 });
      expect(await code(removeExpenseGroupMember(db.em(), actor, group.expenseGroupKey, alice.expenseGroupMemberKey))).toBe('409 expense_group_member_in_use');
      expect(await code(deleteExpenseGroup(db.em(), actor, group.expenseGroupKey))).toBe('409 expense_group_not_empty');
    });

    it('a settlement still holds the group when the expense it paid for is deleted', async () => {
      const context = await sharedDinner();
      const { alice, group, household, you } = context;
      await recordGroupSettlement(db.em(), actorOf(household), group.expenseGroupKey, { amount: 5, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-12', toMemberKey: you.expenseGroupMemberKey });
      await byPerson(context);
      expect(await code(deleteExpenseGroup(db.em(), actorOf(household), group.expenseGroupKey))).toBe('409 expense_group_not_empty');
    });

    it('a settlement linked to a payment on a deleted account can be removed, by anyone in the household, and frees the group', async () => {
      const context = await sharedDinner({ privateAccount: true });
      const { account, alice, group, household, you } = context;
      const actor = actorOf(household);
      const partner = await addPartner(db.em(), household);
      const partnerActor = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
      const theirs = await seedHousehold(db.em());
      const settle = async () => {
        const payback = await addTransaction(db.em(), household, { account, amount: 30, date: JULY_15, status: 'BOOKED' });
        return (await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { amount: 30, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey })).expenseGroupSettlementKey;
      };
      const [one, two] = [await settle(), await settle()];
      const remove = (by: typeof actor, key: number) => code(deleteGroupSettlement(db.em(), by, group.expenseGroupKey, key));
      expect(await remove(partnerActor, one)).toBe('404 not_found');

      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt: new Date() }, { filters: false });

      expect(await remove(actorOf(theirs), one)).toBe('404 not_found');
      expect(await remove(actor, one)).toBeUndefined();
      expect(await remove(partnerActor, two)).toBeUndefined();
      expect(await code(removeExpenseGroupMember(db.em(), actor, group.expenseGroupKey, alice.expenseGroupMemberKey))).toBeUndefined();
      expect(await code(deleteExpenseGroup(db.em(), actor, group.expenseGroupKey))).toBeUndefined();
    });

    it('a payment the bank retracted and sends again keeps its share while the group stands', async () => {
      const { alice, dinner, group, household, you } = await sharedDinner();
      await update(dinner.transactionKey, { transactionStatusKey: household.statuses.EXPIRED });
      await update(dinner.transactionKey, { transactionStatusKey: household.statuses.BOOKED });
      expect(await balanceOf(household, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: -30, [you.expenseGroupMemberKey]: 30 });
    });

    it.each(['the group is deleted', 'a person in it is removed'] as const)('a payment the bank sends again after %s comes back whole, not shared', async (change) => {
      const { alice, dinner, group, household } = await sharedDinner();
      const actor = actorOf(household);
      await update(dinner.transactionKey, { transactionStatusKey: household.statuses.EXPIRED });
      if (change === 'the group is deleted') await deleteExpenseGroup(db.em(), actor, group.expenseGroupKey);
      else await removeExpenseGroupMember(db.em(), actor, group.expenseGroupKey, alice.expenseGroupMemberKey);
      await update(dinner.transactionKey, { transactionStatusKey: household.statuses.BOOKED });

      expect(await totals(household)).toMatchObject({ byCategory: { Restaurants: 60 }, expenses: 60, sqlOut: 60 });
      expect(await code(removeTransactionSplits(db.em(), actor, dinner.transactionKey))).toBeUndefined();
    });

    it('answers a member who cannot see the account the same, while the share is live and once it is gone', async () => {
      const context = await sharedDinner({ privateAccount: true });
      const { alice, group, household } = context;
      const partner = await addPartner(db.em(), household);
      const partnerActor = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
      const seen = async () => [await listGroupExpenses(db.em(), partnerActor, group.expenseGroupKey), (await getGroupBalances(db.em(), partnerActor, group.expenseGroupKey)).currencies];
      expect(await seen()).toEqual([[], []]);
      expect(await code(deleteExpenseGroup(db.em(), partnerActor, group.expenseGroupKey))).toBe('409 expense_group_not_empty');

      await update(context.dinner.transactionKey, { transactionStatusKey: household.statuses.EXPIRED });

      expect(await seen()).toEqual([[], []]);
      expect(await code(removeExpenseGroupMember(db.em(), partnerActor, group.expenseGroupKey, alice.expenseGroupMemberKey))).toBeUndefined();
      expect(await code(deleteExpenseGroup(db.em(), partnerActor, group.expenseGroupKey))).toBeUndefined();
      // The share on the account they cannot see went too.
      expect(await db.em().count(TransactionSplit, { deletedAt: null, transactionKey: context.dinner }, { filters: false })).toBe(0);
    });

    it('never touches another household\'s group or shares', async () => {
      const ours = await sharedDinner();
      const theirs = await sharedDinner();
      await update(ours.dinner.transactionKey, { transactionStatusKey: ours.household.statuses.EXPIRED });
      await update(theirs.dinner.transactionKey, { transactionStatusKey: theirs.household.statuses.EXPIRED });
      expect(await code(deleteExpenseGroup(db.em(), actorOf(ours.household), theirs.group.expenseGroupKey))).toBe('404 not_found');
      await deleteExpenseGroup(db.em(), actorOf(ours.household), ours.group.expenseGroupKey);
      expect(await db.em().count(TransactionSplit, { deletedAt: null, transactionKey: theirs.dinner }, { filters: false })).toBe(2);
    });
  });

  describe('expenses left in a deleted group', () => {
    /** The state a share and a deletion at the same time used to leave: the group gone, the share live. */
    async function stuckDinner(options: { privateAccount?: boolean } = {}) {
      const context = await setup();
      const { alice, group, household, restaurants, you } = context;
      const actor = actorOf(household);
      const account = await addAccount(db.em(), household, { isPrivate: options.privateAccount ?? false, name: 'Dinners' });
      const dinner = await addTransaction(db.em(), household, { account, amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      const payback = await addTransaction(db.em(), household, { account, amount: 30, date: JULY_15, status: 'BOOKED' });
      const shares = [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }];
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares, transactionKey: dinner.transactionKey });
      const settlement = { amount: 30, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey };
      await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, settlement);
      const now = new Date();
      await db.em().nativeUpdate(ExpenseGroup, { expenseGroupKey: group.expenseGroupKey }, { deletedAt: now }, { filters: false });
      await db.em().nativeUpdate(ExpenseGroupMember, { expenseGroupKey: { expenseGroupKey: group.expenseGroupKey } }, { deletedAt: now }, { filters: false });
      const next = await createExpenseGroup(db.em(), actor, { currencyCode: 'EUR', members: [{ name: 'Carol' }], name: 'Next trip' });
      const [nextYou, carol] = next.members;
      return { ...context, actor, carol: carol!, dinner, next, nextYou: nextYou!, payback };
    }
    /** The transactions list, filtered to one category. */
    const listed = async (household: Household, category: Category) => {
      const { transactions } = await listTransactions({ filters: { categoryKeys: { includeUncategorized: false, keys: [category.categoryKey] } }, limit: 50, scope: 'all-accounts', tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey } as Parameters<typeof listTransactions>[0]);
      return transactions.map(({ splits, transactionKey }) => ({ splits, transactionKey }));
    };

    it('read as not shared: whole in every total and in the list, and the payback is income again', async () => {
      const { dinner, household, restaurants } = await stuckDinner();
      expect(await totals(household, [restaurants])).toEqual({ budget: { Restaurants: 60 }, byCategory: { Restaurants: 60 }, expenses: 60, income: 530, sqlIn: 530, sqlOut: 60 });
      expect(await listed(household, restaurants)).toEqual([{ splits: [], transactionKey: dinner.transactionKey }]);
    });

    it('leave a plain split, which names no one, found by its lines only', async () => {
      const { actor, household, restaurants, travel } = await stuckDinner();
      const own = await addCategory(db.em(), household, 'Own');
      const hotel = await addTransaction(db.em(), household, { amount: -50, category: restaurants, date: JULY_10, status: 'BOOKED' });
      const taxi = await addTransaction(db.em(), household, { amount: -9, category: own, date: JULY_10, status: 'BOOKED' });
      await setTransactionSplits(db.em(), actor, hotel.transactionKey, [{ amount: -40, categoryKey: own.categoryKey }, { amount: -10, categoryKey: travel.categoryKey }]);
      // A split's own category is not read, only its lines: give it one no line has.
      await db.em().nativeUpdate(AppuserTransactionCategory, { transactionKey: hotel }, { categoryKey: restaurants }, { filters: false });

      const keys = async (category: Category) => (await listed(household, category)).map((row) => Number(row.transactionKey));
      expect(await keys(travel)).toEqual([hotel.transactionKey]);
      expect((await keys(own)).sort((a, b) => a - b)).toEqual([hotel.transactionKey, taxi.transactionKey]);
      expect(await keys(restaurants)).not.toContain(hotel.transactionKey);
    });

    it('can be split', async () => {
      const { actor, dinner, household, restaurants, travel } = await stuckDinner();
      await setTransactionSplits(db.em(), actor, dinner.transactionKey, [{ amount: -20, categoryKey: restaurants.categoryKey }, { amount: -40, categoryKey: travel.categoryKey }]);
      expect((await totals(household)).byCategory).toEqual({ Restaurants: 20, Travel: 40 });
    });

    it('can be shared elsewhere, and the payback linked elsewhere', async () => {
      const { actor, carol, dinner, household, next, nextYou, payback } = await stuckDinner();
      await shareGroupExpense(db.em(), actor, next.expenseGroupKey, { method: 'equal', paidByMemberKey: nextYou.expenseGroupMemberKey, shares: [{ memberKey: nextYou.expenseGroupMemberKey }, { memberKey: carol.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      const input = { fromMemberKey: carol.expenseGroupMemberKey, toMemberKey: nextYou.expenseGroupMemberKey };
      expect((await suggestSettlementTransactions(db.em(), actor, next.expenseGroupKey, { ...input, limit: 10, search: payback.description ?? '' })).map((found) => found.remainingAmount)).toEqual([30]);
      await recordGroupSettlement(db.em(), actor, next.expenseGroupKey, { ...input, amount: 30, settledOn: '2026-07-15', transactionKey: payback.transactionKey });
      expect(await totals(household)).toMatchObject({ byCategory: { Restaurants: 30 }, income: 500, sqlIn: 500, sqlOut: 30 });
      expect(await balanceOf(household, next.expenseGroupKey)).toEqual({ [carol.expenseGroupMemberKey]: 0, [nextYou.expenseGroupMemberKey]: 0 });
    });

    it('can be linked as a reimbursement', async () => {
      const { actor, dinner, payback } = await stuckDinner();
      expect(await code(linkReimbursement(db.em(), actor, payback.transactionKey, { amount: 30, expenseTransactionKey: dinner.transactionKey }))).toBeUndefined();
    });

    it('can be unshared from the deleted group once, which is then as missing as ever', async () => {
      const { actor, dinner, group, household } = await stuckDinner();
      await unshareGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey);
      expect(await db.em().count(TransactionSplit, { deletedAt: null, transactionKey: dinner }, { filters: false })).toBe(0);
      expect((await totals(household)).byCategory).toEqual({ Restaurants: 60 });
      expect(await code(unshareGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey))).toBe('404 not_found');
    });

    it('tell a member who cannot see the account only that the group is missing', async () => {
      const { dinner, group, household } = await stuckDinner({ privateAccount: true });
      const partner = await addPartner(db.em(), household);
      const theirs = await seedHousehold(db.em());
      const missing = { message: 'Expense group not found', status: 404 };
      for (const actor of [{ appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey }, actorOf(theirs)]) {
        await expect(unshareGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey)).rejects.toMatchObject(missing);
      }
      expect(await db.em().count(TransactionSplit, { deletedAt: null, transactionKey: dinner }, { filters: false })).toBe(2);
    });
  });

  describe('settlements', () => {
    async function sharedDinner() {
      const context = await setup();
      const { alice, bob, group, household, restaurants, you } = context;
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }, { memberKey: bob.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      return { ...context, dinner };
    }

    it('a settlement reduces the balances, and removing it restores them', async () => {
      const { alice, bob, group, household, you } = await sharedDinner();
      const settlement = await recordGroupSettlement(db.em(), actorOf(household), group.expenseGroupKey, { amount: 20, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-12', toMemberKey: you.expenseGroupMemberKey });
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({ [alice.expenseGroupMemberKey]: 0, [bob.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 20 });
      const { currencies } = await getGroupBalances(db.em(), actorOf(household), group.expenseGroupKey);
      expect(currencies[0]!.payments).toEqual([{ amount: 20, fromMemberKey: bob.expenseGroupMemberKey, toMemberKey: you.expenseGroupMemberKey }]);

      await deleteGroupSettlement(db.em(), actorOf(household), group.expenseGroupKey, settlement.expenseGroupSettlementKey);
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({ [alice.expenseGroupMemberKey]: -20, [bob.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 40 });
    });

    it('a friend paying back into the account is not income once linked', async () => {
      const { alice, group, household, restaurants, you } = await sharedDinner();
      const payback = await addTransaction(db.em(), household, { amount: 20, date: JULY_15, status: 'BOOKED' });
      expect(await totals(household, [restaurants])).toMatchObject({ expenses: 20, income: 520, sqlIn: 520 });
      expect((await suggestSettlementTransactions(db.em(), actorOf(household), group.expenseGroupKey, { fromMemberKey: alice.expenseGroupMemberKey, limit: 10, search: payback.description ?? '', toMemberKey: you.expenseGroupMemberKey })).map((row) => row.transactionKey)).toContain(payback.transactionKey);

      await recordGroupSettlement(db.em(), actorOf(household), group.expenseGroupKey, { amount: 20, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey });

      expect(await totals(household, [restaurants])).toEqual({ budget: { Restaurants: 20 }, byCategory: { Restaurants: 20 }, expenses: 20, income: 500, sqlIn: 500, sqlOut: 20 });
      const [listed] = await listGroupSettlements(db.em(), actorOf(household), group.expenseGroupKey);
      expect(listed).toMatchObject({ amount: 20, isLinked: true, transaction: { transactionKey: payback.transactionKey } });
    });

    it.each([20, -20])('a payment of %d split into categories, not shared, can be linked', async (amount) => {
      const { alice, group, household, restaurants, travel, you } = await sharedDinner();
      const actor = actorOf(household);
      const payment = await addTransaction(db.em(), household, { amount, date: JULY_15, status: 'BOOKED' });
      await setTransactionSplits(db.em(), actor, payment.transactionKey, [{ amount: amount / 4, categoryKey: restaurants.categoryKey }, { amount: amount * 3 / 4, categoryKey: travel.categoryKey }]);
      const [from, to] = amount > 0 ? [alice, you] : [you, alice];
      const input = { fromMemberKey: from.expenseGroupMemberKey, toMemberKey: to.expenseGroupMemberKey };

      expect((await suggestSettlementTransactions(db.em(), actor, group.expenseGroupKey, { ...input, limit: 10, search: payment.description ?? '' })).map((row) => row.transactionKey)).toEqual([payment.transactionKey]);
      const recorded = await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...input, amount: 20, settledOn: '2026-07-15', transactionKey: payment.transactionKey });
      expect(recorded).toMatchObject({ appliedAmount: 20, isLinked: true });
    });

    it.each([{ applied: 12, bank: 12 }, { applied: 0, bank: -12 }])('reopens the correct debt when an edited settlement drops to $bank', async ({ applied, bank }) => {
      const { alice, group, household, you } = await sharedDinner();
      const actor = actorOf(household);
      const payback = await addTransaction(db.em(), household, { amount: 20, date: JULY_15, status: 'BOOKED' });
      const input = { fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey };
      const saved = await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...input, amount: 20 });
      const { Transaction } = await import('@entity/Transaction');
      await db.em().nativeUpdate(Transaction, { transactionKey: payback.transactionKey }, {
        editedSettlementAmount: 20, originalAmount: bank, uneditedSettlementAmount: bank,
      });

      expect(await balanceOf(household, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: applied - 20 });
      expect(await listGroupSettlements(db.em(), actor, group.expenseGroupKey)).toEqual([
        expect.objectContaining({ amount: 20, appliedAmount: applied, isLinked: true }),
      ]);
      expect(await totals(household)).toMatchObject({ income: 520 - applied, sqlIn: 520 - applied });

      await deleteGroupSettlement(db.em(), actor, group.expenseGroupKey, saved.expenseGroupSettlementKey);
      const candidates = await suggestSettlementTransactions(db.em(), actor, group.expenseGroupKey, {
        fromMemberKey: input.fromMemberKey, limit: 10, search: payback.description ?? '', toMemberKey: input.toMemberKey,
      });
      expect(candidates.map(({ remainingAmount }) => remainingAmount)).toEqual(applied ? [applied] : []);
      await expect(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...input, amount: 15 })).rejects.toMatchObject({ status: 400 });
    });

    it('reopens the debt when a linked payment expires and clears it when booked', async () => {
      const { alice, bob, group, household, you } = await sharedDinner();
      const actor = actorOf(household);
      const payback = await addTransaction(db.em(), household, { amount: 20, date: JULY_15, status: 'PENDING' });
      const base = { fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey };
      await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...base, amount: 15, transactionKey: payback.transactionKey });
      await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...base, amount: 5 });
      const setStatus = (status: 'BOOKED' | 'EXPIRED') =>
        db.em().nativeUpdate(Transaction, { transactionKey: payback.transactionKey }, { transactionStatusKey: household.statuses[status] });
      const paid = { [alice.expenseGroupMemberKey]: 0, [bob.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 20 };
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual(paid);

      await setStatus('EXPIRED');
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({ [alice.expenseGroupMemberKey]: -15, [bob.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 35 });
      expect((await getExpenseGroup(db.em(), actor, group.expenseGroupKey)).yourBalances).toEqual([{ amount: 35, currencyCode: 'EUR' }]);
      const [, expiredSettlement] = await listGroupSettlements(db.em(), actor, group.expenseGroupKey);
      expect(expiredSettlement).toMatchObject({ amount: 15, isLinked: true, transaction: null });

      await setStatus('BOOKED');
      expect(await balanceOf(household, group.expenseGroupKey)).toEqual(paid);
      expect((await listGroupSettlements(db.em(), actor, group.expenseGroupKey))[1]).toMatchObject({ amount: 15, transaction: { transactionKey: payback.transactionKey } });
    });

    it('apportions a smaller settlement across groups at storage precision', async () => {
      const { alice, bob, group, household, you } = await sharedDinner();
      const actor = actorOf(household);
      const trip = await createExpenseGroup(db.em(), actor, { currencyCode: 'EUR', members: [{ name: 'Charlie' }], name: 'Another trip' });
      const [tripYou, charlie] = trip.members;
      const payback = await addTransaction(db.em(), household, { amount: 40, date: JULY_15, status: 'BOOKED' });
      const input = { amount: 20, settledOn: '2026-07-15', transactionKey: payback.transactionKey };
      await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...input, fromMemberKey: alice.expenseGroupMemberKey, toMemberKey: you.expenseGroupMemberKey });
      await recordGroupSettlement(db.em(), actor, trip.expenseGroupKey, { ...input, fromMemberKey: charlie!.expenseGroupMemberKey, toMemberKey: tripYou!.expenseGroupMemberKey });

      await db.em().nativeUpdate(Transaction, { transactionKey: payback.transactionKey }, { appuserSettlementAmount: 25.0001, editedSettlementAmount: 25.0001 });

      expect(await balanceOf(household, group.expenseGroupKey)).toEqual({ [alice.expenseGroupMemberKey]: -7.5, [bob.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 27.5 });
      expect(await balanceOf(household, trip.expenseGroupKey)).toEqual({ [charlie!.expenseGroupMemberKey]: 12.5001, [tripYou!.expenseGroupMemberKey]: -12.5001 });
      expect((await listGroupSettlements(db.em(), actor, group.expenseGroupKey))[0]).toMatchObject({ amount: 20, appliedAmount: 12.5 });
      expect((await listGroupSettlements(db.em(), actor, trip.expenseGroupKey))[0]).toMatchObject({ amount: 20, appliedAmount: 12.5001 });
      expect(await totals(household)).toMatchObject({ income: 500, sqlIn: 500 });

      await db.em().nativeUpdate(Transaction, { transactionKey: payback.transactionKey }, { appuserSettlementAmount: 50, editedSettlementAmount: 50 });
      expect((await listGroupSettlements(db.em(), actor, group.expenseGroupKey))[0]).toMatchObject({ amount: 20, appliedAmount: 20 });
      expect(await totals(household)).toMatchObject({ income: 510, sqlIn: 510 });
    });

    it.each(['reversal', 'transfer', 'currency'] as const)('suspends a linked repayment after a %s', async (change) => {
      const { alice, group, household, you } = await sharedDinner();
      const actor = actorOf(household);
      const em = db.em();
      const payback = await addTransaction(em, household, { amount: 20, date: JULY_15, status: 'BOOKED' });
      await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { amount: 20, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey });
      const transfer = em.create(TransactionType, { displayName: 'Transfer in', name: 'TRANSFER_IN' }, { partial: true });
      const usd = await currencyFor(em, 'USD');
      await em.flush();

      const update = change === 'reversal' ? { appuserSettlementAmount: -20, settlementAmount: -20 }
        : change === 'transfer' ? { transactionTypeKey: transfer } : { settlementCurrencyKey: usd };
      await em.nativeUpdate(Transaction, { transactionKey: payback.transactionKey }, update);

      expect(await balanceOf(household, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: -20, [you.expenseGroupMemberKey]: 40 });
      expect((await listGroupSettlements(db.em(), actor, group.expenseGroupKey))[0]).toMatchObject({ amount: 20, appliedAmount: 0, isLinked: true });
      const expenses = change === 'reversal' ? 40 : 20;
      expect(await totals(household)).toMatchObject({ expenses, sqlOut: expenses });
    });

    it('refuses a link the wrong way, in another currency, over the amount, or between two outsiders', async () => {
      const { alice, bob, group, household, you } = await sharedDinner();
      const actor = actorOf(household);
      const payback = await addTransaction(db.em(), household, { amount: 15, date: JULY_15, status: 'BOOKED' });
      const outgoing = await addTransaction(db.em(), household, { amount: -15, date: JULY_15, status: 'BOOKED' });
      const usd = await currencyFor(db.em(), 'USD');
      const dollars = await addAccount(db.em(), household, { currency: usd });
      const dollarPayback = await addTransaction(db.em(), household, { account: dollars, amount: 20, currency: usd, date: JULY_15, status: 'BOOKED' });
      const base = { fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey };

      expect(await code(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...base, amount: 15, transactionKey: outgoing.transactionKey }))).toBe('400 expense_group_settlement_invalid');
      expect(await code(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...base, amount: 20, transactionKey: dollarPayback.transactionKey }))).toBe('400 expense_group_currency_mismatch');
      expect(await code(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...base, amount: 20, transactionKey: payback.transactionKey }))).toBe('400 expense_group_amount_exceeded');
      expect(await code(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { amount: 5, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: bob.expenseGroupMemberKey, transactionKey: payback.transactionKey }))).toBe('400 expense_group_settlement_invalid');
      expect(await code(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { ...base, amount: 5, toMemberKey: alice.expenseGroupMemberKey }))).toBe('400 expense_group_settlement_invalid');
    });
  });

  describe('reimbursements', () => {
    it('offers only reimbursement pairs that are free of expense group roles', async () => {
      const { alice, group, household, you } = await setup();
      const actor = actorOf(household);
      const dinner = await addTransaction(db.em(), household, { amount: -60, date: JULY_10, status: 'BOOKED' });
      const purchase = await addTransaction(db.em(), household, { amount: -30, date: JULY_10, status: 'BOOKED' });
      const payback = await addTransaction(db.em(), household, { amount: 30, date: JULY_15, status: 'BOOKED' });
      const refund = await addTransaction(db.em(), household, { amount: 30, date: JULY_15, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, {
        method: 'equal',
        paidByMemberKey: you.expenseGroupMemberKey,
        shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }],
        transactionKey: dinner.transactionKey,
      });
      const settlement = await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, {
        amount: 30,
        fromMemberKey: alice.expenseGroupMemberKey,
        settledOn: '2026-07-15',
        toMemberKey: you.expenseGroupMemberKey,
        transactionKey: payback.transactionKey,
      });

      const suggestions = async (transaction: Transaction, search?: string) =>
        (await suggestReimbursementCounterparts(db.em(), actor, transaction.transactionKey, { limit: 10, search })).map((row) => row.transactionKey);

      expect(await Promise.all([suggestions(refund), suggestions(purchase), suggestions(dinner), suggestions(payback)])).toEqual([
        [purchase.transactionKey], [refund.transactionKey], [], [],
      ]);
      expect(await suggestions(refund, dinner.description ?? undefined)).toEqual([]);
      expect(await suggestions(purchase, payback.description ?? undefined)).toEqual([]);

      await deleteGroupSettlement(db.em(), actor, group.expenseGroupKey, settlement.expenseGroupSettlementKey);
      await unshareGroupExpense(db.em(), actor, group.expenseGroupKey, dinner.transactionKey);

      expect(await suggestions(refund)).toContain(dinner.transactionKey);
      expect(await suggestions(purchase)).toContain(payback.transactionKey);
    });

    it('never counts a shared expense or a settlement again as a reimbursement, and the other way round', async () => {
      const { alice, group, household, restaurants, you } = await setup();
      const actor = actorOf(household);
      const dinner = await addTransaction(db.em(), household, { amount: -60, category: restaurants, date: JULY_10, status: 'BOOKED' });
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }], transactionKey: dinner.transactionKey });
      const payback = await addTransaction(db.em(), household, { amount: 30, date: JULY_15, status: 'BOOKED' });

      // The friend's money cannot reimburse the shared dinner: their share is already off the totals.
      expect(await code(linkReimbursement(db.em(), actor, payback.transactionKey, { amount: 30, expenseTransactionKey: dinner.transactionKey }))).toBe('409 transaction_in_expense_group');

      // A settlement's transaction cannot be a reimbursement either.
      await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { amount: 30, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey });
      const other = await addTransaction(db.em(), household, { amount: -30, category: restaurants, date: JULY_10, status: 'BOOKED' });
      expect(await code(linkReimbursement(db.em(), actor, payback.transactionKey, { amount: 10, expenseTransactionKey: other.transactionKey }))).toBe('409 transaction_in_expense_group');
      expect(await totals(household, [restaurants])).toMatchObject({ byCategory: { Restaurants: 60 }, expenses: 60, income: 500 });

      // And a reimbursed expense or a refund linked as a reimbursement cannot be shared or settle.
      const refunded = await addTransaction(db.em(), household, { amount: -50, category: restaurants, date: JULY_10, status: 'BOOKED' });
      const refund = await addTransaction(db.em(), household, { amount: 10, date: JULY_15, status: 'BOOKED' });
      await linkReimbursement(db.em(), actor, refund.transactionKey, { amount: 10, expenseTransactionKey: refunded.transactionKey });
      expect(await code(shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: alice.expenseGroupMemberKey }], transactionKey: refunded.transactionKey }))).toBe('409 expense_group_transaction_conflict');
      expect(await code(recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { amount: 10, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: refund.transactionKey }))).toBe('409 expense_group_transaction_conflict');
      expect(await code(shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: alice.expenseGroupMemberKey }], transactionKey: payback.transactionKey }))).toBe('409 expense_group_transaction_conflict');
    });
  });

  describe('tenancy and privacy', () => {
    it('offers only accounts the member can use when linking a settlement', async () => {
      const { alice, group, household, you } = await setup();
      const em = db.em();
      const partner = await addPartner(em, household);
      const privateAccount = await addAccount(em, household, { isPrivate: true });
      await addShare(em, household, privateAccount, partner, 'read');
      await addTransaction(em, household, { account: privateAccount, amount: 30, date: new Date(), status: 'BOOKED' });
      const eligible = await addTransaction(em, household, { amount: 30, date: new Date(), status: 'BOOKED' });

      const suggestions = await suggestSettlementTransactions(em, { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey }, group.expenseGroupKey, {
        fromMemberKey: alice.expenseGroupMemberKey,
        limit: 10,
        toMemberKey: you.expenseGroupMemberKey,
      });

      expect(suggestions.map(({ transactionKey }) => transactionKey)).toEqual([eligible.transactionKey]);
    });

    it('finds an eligible settlement when recent expired transactions fill the suggestion window', async () => {
      const { alice, group, household, you } = await setup();
      const em = db.em();
      const now = Date.now();
      const eligible = await addTransaction(em, household, { amount: 30, date: new Date(now - 60_000), status: 'BOOKED' });
      for (let index = 0; index < 200; index++) {
        await addTransaction(em, household, { amount: 30, date: new Date(now), status: 'EXPIRED' });
      }

      const suggestions = await suggestSettlementTransactions(em, actorOf(household), group.expenseGroupKey, {
        fromMemberKey: alice.expenseGroupMemberKey,
        limit: 1,
        toMemberKey: you.expenseGroupMemberKey,
      });

      expect(suggestions.map(({ transactionKey }) => transactionKey)).toEqual([eligible.transactionKey]);
    });

    it('lets a member who may only view an account see its shared expense, but not change it', async () => {
      const { alice, group, household, you } = await setup();
      const partner = await addPartner(db.em(), household);
      const partnerActor = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
      const privateAccount = await addAccount(db.em(), household, { isPrivate: true, name: 'Private' });
      await addShare(db.em(), household, privateAccount, partner, 'read');
      const dinner = await addTransaction(db.em(), household, { account: privateAccount, amount: -60, date: JULY_10, status: 'BOOKED' });
      const payback = await addTransaction(db.em(), household, { account: privateAccount, amount: 30, date: JULY_15, status: 'BOOKED' });
      const shares = [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }];

      expect(await code(shareGroupExpense(db.em(), partnerActor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares, transactionKey: dinner.transactionKey }))).toBe('403 account_read_only');
      await shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares, transactionKey: dinner.transactionKey });
      // Shared with them, so it is in what they see.
      expect((await listGroupExpenses(db.em(), partnerActor, group.expenseGroupKey)).map((row) => row.transaction.transactionKey)).toEqual([dinner.transactionKey]);
      expect(await code(unshareGroupExpense(db.em(), partnerActor, group.expenseGroupKey, dinner.transactionKey))).toBe('403 account_read_only');
      expect(await code(recordGroupSettlement(db.em(), partnerActor, group.expenseGroupKey, { amount: 30, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey }))).toBe('403 account_read_only');
      const settlement = await recordGroupSettlement(db.em(), actorOf(household), group.expenseGroupKey, { amount: 30, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: payback.transactionKey });
      expect((await listGroupSettlements(db.em(), partnerActor, group.expenseGroupKey))[0]).toMatchObject({ transaction: { transactionKey: payback.transactionKey } });
      expect(await code(deleteGroupSettlement(db.em(), partnerActor, group.expenseGroupKey, settlement.expenseGroupSettlementKey))).toBe('403 account_read_only');
    });

    it('never reaches another household\'s group or transaction', async () => {
      const { alice, group, household, you } = await setup();
      const theirs = await seedHousehold(db.em());
      const theirTransaction = await addTransaction(db.em(), theirs, { amount: -40, date: JULY_10, status: 'BOOKED' });

      expect(await code(getExpenseGroup(db.em(), actorOf(theirs), group.expenseGroupKey))).toBe('404 not_found');
      expect(await code(getGroupBalances(db.em(), actorOf(theirs), group.expenseGroupKey))).toBe('404 not_found');
      expect(await code(recordGroupSettlement(db.em(), actorOf(theirs), group.expenseGroupKey, { amount: 5, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey }))).toBe('404 not_found');
      expect(await listExpenseGroups(db.em(), actorOf(theirs))).toEqual([]);
      expect(await code(shareGroupExpense(db.em(), actorOf(household), group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares: [{ memberKey: alice.expenseGroupMemberKey }], transactionKey: theirTransaction.transactionKey }))).toBe('404 not_found');
    });

    it('keeps an expense on a private account out of the partner\'s sight and balances', async () => {
      const { alice, group, household, you } = await setup();
      const partner = await addPartner(db.em(), household);
      const partnerActor = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
      const privateAccount = await addAccount(db.em(), household, { isPrivate: true, name: 'Private' });
      const secret = await addTransaction(db.em(), household, { account: privateAccount, amount: -80, date: JULY_10, status: 'BOOKED' });
      const shared = await addTransaction(db.em(), household, { amount: -20, date: JULY_10, status: 'BOOKED' });
      const actor = actorOf(household);
      const shares = [{ memberKey: you.expenseGroupMemberKey }, { memberKey: alice.expenseGroupMemberKey }];
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares, transactionKey: secret.transactionKey });
      await shareGroupExpense(db.em(), actor, group.expenseGroupKey, { method: 'equal', paidByMemberKey: you.expenseGroupMemberKey, shares, transactionKey: shared.transactionKey });

      expect((await listGroupExpenses(db.em(), partnerActor, group.expenseGroupKey)).map((row) => row.transaction.transactionKey)).toEqual([shared.transactionKey]);
      expect(await balanceOf({ ...household, appuser: partner }, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: -10, [you.expenseGroupMemberKey]: 10 });
      expect(await balanceOf(household, group.expenseGroupKey)).toMatchObject({ [alice.expenseGroupMemberKey]: -50, [you.expenseGroupMemberKey]: 50 });
      expect(await code(unshareGroupExpense(db.em(), partnerActor, group.expenseGroupKey, secret.transactionKey))).toBe('404 not_found');
      expect(await code(getGroupExpense(db.em(), partnerActor, group.expenseGroupKey, secret.transactionKey))).toBe('404 not_found');

      // A settlement linked to the private account shows no transaction to the partner, who cannot remove it.
      const secretPayback = await addTransaction(db.em(), household, { account: privateAccount, amount: 40, date: JULY_15, status: 'BOOKED' });
      const settlement = await recordGroupSettlement(db.em(), actor, group.expenseGroupKey, { amount: 40, fromMemberKey: alice.expenseGroupMemberKey, settledOn: '2026-07-15', toMemberKey: you.expenseGroupMemberKey, transactionKey: secretPayback.transactionKey });
      expect((await listGroupSettlements(db.em(), partnerActor, group.expenseGroupKey))[0]).toMatchObject({ isLinked: true, transaction: null });
      expect(await code(deleteGroupSettlement(db.em(), partnerActor, group.expenseGroupKey, settlement.expenseGroupSettlementKey))).toBe('404 not_found');
    });
  });
});
