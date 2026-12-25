import { describe, expect, it, vi } from 'vitest';

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { dataFiles, exportBytes } from '@app/__tests__/__helpers__/restore-fixtures';
import type { Appuser } from '@entity/Appuser';
import { GoalType } from '@entity/Goal';
import { Loan } from '@entity/Loan';
import { LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { GoalService } from '../goal.service';

/*
 * A loan is its owner's alone, but a goal is the household's: the others see the goal as it was
 * written, and nothing of the loan it is linked to.
 */
describe('a debt goal linked to a loan', () => {
  const db = useTestDatabase();

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 777,
      currencyKey: household.currency,
      includeInNetWorth: true,
      name: 'Secret car loan',
      notes: 'Secret notes',
      openingBalanceDate: new Date('2026-01-01T00:00:00Z'),
      openingPrincipalBalance: 4321,
      ownerAppuserKey: household.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      providerName: 'Secret bank',
      rateType: LoanRateType.FIXED,
      regularPaymentAmount: 98.76,
      status: LoanStatus.ACTIVE,
      tenantKey: household.tenant,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await em.flush();
    const contextOf = (member: Appuser) => ({ appuserKey: member.appuserKey, tenantKey: household.tenant.tenantKey });
    const create = (member: Appuser) => new GoalService(db.em()).createGoal({
      ...contextOf(member),
      annualInterestRateBps: 500,
      currencyKey: household.currency.currencyKey,
      currentBalance: 1000,
      loanKey: loan.loanKey,
      minimumPayment: 100,
      name: 'Debt payoff',
      targetAmount: 1000,
      type: GoalType.DEBT_PAYDOWN,
    });
    const everythingFor = async (member: Appuser, goalKey: number) => {
      const context = contextOf(member);
      const goals = new GoalService(db.em());
      return {
        activity: await goals.getGoalActivity({ ...context, goalKey, limit: 50, offset: 0 }),
        detail: await goals.getGoal({ ...context, goalKey }),
        exported: dataFiles(await exportBytes(db.em(), context)),
        list: await goals.listGoals(context),
        strategy: await goals.getDebtStrategy(context),
      };
    };
    return { create, everythingFor, owner: household.appuser, partner };
  }

  it('shows another member the goal as written, and no name, lender or notes of the loan', async () => {
    const { create, everythingFor, owner, partner } = await setup();
    const { goalKey } = await create(owner);

    const seen = await everythingFor(partner, goalKey);

    expect(seen.detail.goal).toMatchObject({ annualInterestRateBps: 500, currentBalance: 1000, minimumPayment: 100, name: 'Debt payoff' });
    expect(seen.list.map((goal) => goal.name)).toEqual(['Debt payoff']);
    expect(seen.strategy.debts.map((debt) => debt.name)).toEqual(['Debt payoff']);
    expect(seen.exported['goals']).toMatchObject([{ loanId: null, name: 'Debt payoff' }]);
    expect(seen.exported['loans']).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain('Secret');

    const own = await everythingFor(owner, goalKey);
    expect(own.exported['loans']).toMatchObject([{ name: 'Secret car loan' }]);
    expect(own.exported['goals']![0]!['loanId']).toBe(own.exported['loans']![0]!['id']);
  });

  it('is linked only by the owner of the loan', async () => {
    const { create, partner } = await setup();
    await expect(create(partner)).rejects.toThrow('Loan facility not found');
  });
});
