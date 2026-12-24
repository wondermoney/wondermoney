import { describe, expect, it, vi } from 'vitest';

import { addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type Appuser, SupportedLanguages } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import type { Transaction } from '@entity/Transaction';
import { LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { listTransactions, type TransactionListRequest } from '../transaction-list.service';

/*
 * A loan is its owner's alone, but a repayment on a shared account is everyone's: the others see how
 * the payment splits, which their spending totals follow, and never what the loan is called.
 */
describe('loan names on a shared account', () => {
  const db = useTestDatabase();
  const PAID_ON = new Date('2026-07-01T12:00:00Z');

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const payment = await addTransaction(em, household, { amount: -100, date: PAID_ON, status: 'BOOKED' });

    const repay = async (owner: Appuser, name: string, amounts: { feeAmount: number; interestAmount: number; principalAmount: number }, transaction: Transaction = payment) => {
      const loan = em.create(Loan, {
        amortizationMethod: LoanAmortizationMethod.FRENCH,
        currencyKey: household.currency,
        includeInNetWorth: true,
        name,
        openingBalanceDate: new Date('2026-01-01T00:00:00Z'),
        openingPrincipalBalance: 1000,
        ownerAppuserKey: owner,
        paymentFrequency: LoanPaymentFrequency.MONTHLY,
        providerName: `${name} bank`,
        rateType: LoanRateType.FIXED,
        status: LoanStatus.ACTIVE,
        tenantKey: household.tenant,
        type: LoanType.AUTO_LOAN,
      }, { partial: true });
      em.create(LoanRepaymentLink, {
        ...amounts,
        allocationSource: LoanAllocationSource.MANUAL,
        linkedByAppuserKey: owner,
        loanKey: loan,
        needsReview: false,
        paymentDate: PAID_ON,
        tenantKey: household.tenant,
        totalPaymentAmount: amounts.feeAmount + amounts.interestAmount + amounts.principalAmount,
        transactionKey: transaction,
      }, { partial: true });
      await em.flush();
    };

    const list = (viewer: Appuser, scope: TransactionListRequest['scope'] = 'all-accounts') =>
      listTransactions({ filters: { excludeNonSpending: true }, householdRole: HouseholdRole.MEMBER, limit: 50, scope, tenantKey: household.tenant.tenantKey, viewerAppuserKey: viewer.appuserKey });
    const repaymentFor = async (viewer: Appuser, scope?: TransactionListRequest['scope']) => {
      const [row] = (await list(viewer, scope)).transactions;
      return (row as undefined | { loanRepayment?: { loanKey: number; loanKeys: number[]; loanName: string } })?.loanRepayment;
    };
    return { em, household, list, owner: household.appuser, partner, repay, repaymentFor };
  }

  const SPLIT = { feeAmount: 1, interestAmount: 5, principalAmount: 94 };

  it.each(['all accounts', 'one account'])('shows the name to the loan owner only, and the split to both (%s)', async (scopeName) => {
    const { household, list, owner, partner, repay, repaymentFor } = await setup();
    await repay(owner, 'Secret car loan', SPLIT);
    const scope = scopeName === 'one account' ? { accountKey: household.account.accountKey } : 'all-accounts';

    expect(await repaymentFor(partner, scope)).toMatchObject({ ...SPLIT, loanName: 'Loan repayment', loanNameHidden: true, spendingAmount: 6 });
    expect(await repaymentFor(owner, scope)).toMatchObject({ ...SPLIT, loanName: 'Secret car loan', loanNameHidden: false, spendingAmount: 6 });

    const [ownerPage, partnerPage] = [await list(owner, scope), await list(partner, scope)];
    expect(JSON.stringify(partnerPage)).not.toContain('Secret');
    expect(partnerPage.totalAmount).toBe(-6);
    expect([partnerPage.totalAmount, partnerPage.moneyIn, partnerPage.moneyOut, partnerPage.total]).toEqual([ownerPage.totalAmount, ownerPage.moneyIn, ownerPage.moneyOut, ownerPage.total]);
  });

  it('gives each member only the names of their own loans when one payment repays several', async () => {
    const { em, household, owner, partner, repay, repaymentFor } = await setup();
    const third = await addPartner(em, household);
    await repay(owner, 'Mortgage', { feeAmount: 0, interestAmount: 5, principalAmount: 45 });
    await repay(partner, 'Bike', { feeAmount: 1, interestAmount: 4, principalAmount: 45 });
    const both = { feeAmount: 1, interestAmount: 9, principalAmount: 90, spendingAmount: 10 };

    expect(await repaymentFor(owner)).toMatchObject({ ...both, loanName: 'Mortgage', loanNameHidden: false });
    expect(await repaymentFor(partner)).toMatchObject({ ...both, loanName: 'Bike', loanNameHidden: false });
    expect(await repaymentFor(third)).toMatchObject({ ...both, loanName: 'Loan repayment', loanNameHidden: true });
  });

  // Released apps refuse the whole page without a name and at least one positive loan key.
  it.each(Object.values(SupportedLanguages))('still answers a neutral name and loan keys, in the language of the account (%s)', async (language) => {
    const { em, owner, partner, repay, repaymentFor } = await setup();
    await repay(owner, 'Secret car loan', SPLIT);
    partner.language = language;
    await em.flush();

    const repayment = await repaymentFor(partner);

    expect(repayment?.loanName).toMatch(/\S/);
    expect(repayment?.loanName).not.toContain('Secret');
    expect(repayment?.loanName === 'Loan repayment').toBe(language === SupportedLanguages.EN);
    expect(repayment?.loanKeys).toEqual([repayment?.loanKey]);
    expect(repayment?.loanKey).toBeGreaterThan(0);
  });
});
