import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addAccount, addCategory, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { ExpenseGroup } from '@entity/ExpenseGroup';
import { ExpenseGroupMember } from '@entity/ExpenseGroupMember';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import { type AiToolName, executeAiTool } from '@service/ai-tools/ai-tool-types';
import { AI_TOOL_DEFINITIONS } from '@service/ai-tools/ai-tools.service';
import { LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

interface ToolRow {
  amount: number;
  category: null | string;
  date: string;
  id?: number;
}

describe('assistant transaction lists follow the spending scope', () => {
  const db = useTestDatabase();
  const day = (date: number) => new Date(`2026-07-${String(date).padStart(2, '0')}T12:00:00Z`);

  beforeEach(() => {
    vi.useFakeTimers({ now: day(15), toFake: ['Date'] });
  });
  afterEach(() => vi.useRealTimers());

  async function rows(name: AiToolName, input: unknown, home: Household): Promise<ToolRow[]> {
    DI.em = db.em();
    const tool = AI_TOOL_DEFINITIONS.find((definition) => definition.name === name);
    if (!tool) throw new Error(`Unknown tool ${name}`);
    return (await executeAiTool<{ transactions: ToolRow[] }>(tool, input, {
      appuserKey: home.appuser.appuserKey, currency: 'EUR', tenantKey: home.tenant.tenantKey,
    })).data.transactions;
  }

  it('finds visible closed-account rows, including income, but keeps transfers, hidden rows and other households out', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const other = await seedHousehold(em);
    const partner = await addPartner(em, home);
    const closed = await addAccount(em, home);
    const privateAccount = await addAccount(em, home, { isPrivate: true, owner: partner });
    closed.closed = privateAccount.closed = other.account.closed = true;
    const savings = await addCategory(em, home, 'Savings');
    savings.countsAsSpending = false;
    const transferOut = em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
    const transferIn = em.create(TransactionType, { displayName: 'Transfer in', name: 'TRANSFER_IN' }, { partial: true });
    await em.flush();

    const expense = await addTransaction(em, home, { account: closed, amount: -20, date: day(2), status: 'PENDING' });
    const income = await addTransaction(em, home, { account: closed, amount: 3000, date: day(3), status: 'BOOKED' });
    await addTransaction(em, home, { account: closed, amount: -400, date: day(4), hidden: true, status: 'BOOKED' });
    await addTransaction(em, home, { account: closed, amount: -500, date: day(5), status: 'EXPIRED' });
    // A manually marked transfer has no counterpart. A matched pair carries one on both halves.
    await addTransaction(em, home, { amount: -600, date: day(6), status: 'BOOKED', type: transferOut });
    const sent = await addTransaction(em, home, { amount: -700, date: day(7), status: 'BOOKED', type: transferOut });
    const received = await addTransaction(em, home, { account: closed, amount: 700, date: day(7), status: 'BOOKED', type: transferIn });
    sent.transferCounterpartKey = received;
    received.transferCounterpartKey = sent;
    await addTransaction(em, home, { amount: -800, category: savings, date: day(8), status: 'BOOKED' });
    await addTransaction(em, home, { account: privateAccount, amount: -900, appuser: partner, date: day(9), status: 'BOOKED' });
    await addTransaction(em, other, { amount: -1000, date: day(10), status: 'BOOKED' });
    await em.flush();

    const search = await rows('search_transactions', { limit: 100 }, home);
    expect(search.map((row) => row.id).sort()).toEqual([expense.transactionKey, income.transactionKey].sort());
    expect((await rows('search_transactions', { accountId: closed.accountKey, limit: 100 }, home)).map((row) => row.amount).sort((a, b) => a - b)).toEqual([-20, 3000]);
    for (const accountId of [privateAccount.accountKey, other.account.accountKey]) expect(await rows('search_transactions', { accountId, limit: 100 }, home)).toEqual([]);
    expect(await rows('get_large_transactions_summary', { period: 'current_month' }, home)).toEqual([
      expect.objectContaining({ amount: -20 }),
    ]);
  });

  it('ranks one expense per transaction using the spending share, net reimbursements and loan charges', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const food = await addCategory(em, home, 'Food');
    const bills = await addCategory(em, home, 'Bills');
    const savings = await addCategory(em, home, 'Savings');
    savings.countsAsSpending = false;
    await em.flush();

    await addTransaction(em, home, { amount: -120, category: food, date: day(2), status: 'BOOKED' });
    const mixed = await addTransaction(em, home, { amount: -1000, date: day(3), status: 'BOOKED' });
    const split = await addTransaction(em, home, { amount: -100, date: day(4), status: 'BOOKED' });
    for (const [transaction, categories, amounts] of [[mixed, [food, savings], [-50, -950]], [split, [food, bills], [-60, -40]]] as const) {
      categories.forEach((category, position) => em.create(TransactionSplit, { amount: amounts[position], categoryKey: category, position, tenantKey: home.tenant, transactionKey: transaction }, { partial: true }));
    }
    const repaid = await addTransaction(em, home, { amount: -500, category: bills, date: day(5), status: 'BOOKED' });
    const loan = em.create(Loan, { currencyKey: home.currency, name: 'Loan', openingBalanceDate: day(1), openingPrincipalBalance: 1000, ownerAppuserKey: home.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: home.tenant, type: LoanType.PERSONAL_LOAN }, { partial: true });
    em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 5, interestAmount: 25, linkedByAppuserKey: home.appuser, loanKey: loan, paymentDate: day(5), principalAmount: 470, tenantKey: home.tenant, totalPaymentAmount: 500, transactionKey: repaid }, { partial: true });

    const reimbursed = await addTransaction(em, home, { amount: -200, category: food, date: day(6), status: 'BOOKED' });
    const refund = await addTransaction(em, home, { amount: 150, date: day(7), status: 'BOOKED' });
    em.create(TransactionReimbursement, { amount: 150, expenseTransactionKey: reimbursed, linkedByAppuserKey: home.appuser, reimbursementTransactionKey: refund, tenantKey: home.tenant }, { partial: true });

    const dinner = await addTransaction(em, home, { amount: -60, date: day(8), status: 'BOOKED' });
    const group = em.create(ExpenseGroup, { currencyKey: home.currency, name: 'Dinner', tenantKey: home.tenant }, { partial: true });
    const own = em.create(ExpenseGroupMember, { appuserKey: home.appuser, expenseGroupKey: group, name: 'Owner', tenantKey: home.tenant }, { partial: true });
    const guest = em.create(ExpenseGroupMember, { expenseGroupKey: group, name: 'Guest', tenantKey: home.tenant }, { partial: true });
    em.create(TransactionSplit, { amount: -20, categoryKey: food, expenseGroupMemberKey: own, position: 0, tenantKey: home.tenant, transactionKey: dinner }, { partial: true });
    em.create(TransactionSplit, { amount: -40, categoryKey: food, expenseGroupMemberKey: guest, position: 1, tenantKey: home.tenant, transactionKey: dinner }, { partial: true });
    await em.flush();

    const largest = await rows('get_large_transactions_summary', { period: 'current_month' }, home);
    expect(largest.map((row) => row.amount)).toEqual([-120, -100, -50, -50, -30, -20]);
    expect(Object.fromEntries(largest.map((row) => [row.date.slice(0, 10), [row.amount, row.category]]))).toEqual({
      '2026-07-02': [-120, 'Food'], '2026-07-03': [-50, 'Food'], '2026-07-04': [-100, null],
      '2026-07-05': [-30, 'Bills'], '2026-07-06': [-50, 'Food'], '2026-07-08': [-20, 'Food'],
    });
  });

  it('matches a split category in search while returning and filtering by the whole signed transaction amount', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const food = await addCategory(em, home, 'Food');
    const bills = await addCategory(em, home, 'Bills');
    const payment = await addTransaction(em, home, { amount: -100, date: day(3), status: 'BOOKED' });
    em.create(TransactionSplit, { amount: -60, categoryKey: food, position: 0, tenantKey: home.tenant, transactionKey: payment }, { partial: true });
    em.create(TransactionSplit, { amount: -40, categoryKey: bills, position: 1, tenantKey: home.tenant, transactionKey: payment }, { partial: true });
    await em.flush();

    expect(await rows('search_transactions', { amountMax: 100, amountMin: 100, categoryId: bills.categoryKey, limit: 100 }, home)).toEqual([
      expect.objectContaining({ amount: -100, id: payment.transactionKey }),
    ]);
  });
});
