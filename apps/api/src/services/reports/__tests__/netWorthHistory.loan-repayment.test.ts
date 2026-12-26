import { describe, expect, it } from 'vitest';

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { LoanAdjustmentType, LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { NetWorthService } from '@service/net-worth/net-worth.service';

import { getNetWorthHistoryReport } from '../netWorthHistory.service';
import type { ReportServiceInput } from '../report-filters';
import { getMonthKey, monthRange } from '../report-months';

/*
 * A repayment leaves the account and comes off the loan in the same month of the viewer's calendar,
 * so its principal never changes net worth: only its interest does.
 */
describe('net worth history around a loan repayment at a month\'s end', () => {
  const db = useTestDatabase();

  const OPENING_BALANCE = 50_000;
  const OPENING_PRINCIPAL = 10_000;

  interface Repayment { date: string; interest?: number; principal: number }

  /** An account with 50,000 and a loan of 10,000, and the repayments made from one to the other. */
  async function household({ correction, openedOn = '2026-01-01', repayments, status = LoanStatus.ACTIVE }: { correction?: { amount: number; day: string }; openedOn?: string; repayments: Repayment[]; status?: LoanStatus }) {
    const em = db.em();
    const seeded = await seedHousehold(em);
    const paid = repayments.reduce((sum, { interest = 0, principal }) => sum + principal + interest, 0);
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = ?, "opening_balance" = ?, "opening_balance_date" = ? where "account_key" = ?',
      ['2026-01-01T00:00:00Z', OPENING_BALANCE - paid, OPENING_BALANCE, '2026-01-01T00:00:00Z', seeded.account.accountKey],
    );
    const loan = em.create(Loan, {
      currencyKey: seeded.currency,
      includeInNetWorth: true,
      name: 'Car loan',
      openingBalanceDate: new Date(openedOn),
      openingPrincipalBalance: OPENING_PRINCIPAL,
      ownerAppuserKey: seeded.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED,
      status,
      tenantKey: seeded.tenant,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
    if (correction) {
      em.create(LoanAdjustment, { amount: correction.amount, createdByAppuserKey: seeded.appuser, effectiveDate: new Date(correction.day), loanKey: loan, tenantKey: seeded.tenant, type: LoanAdjustmentType.BALANCE_CORRECTION }, { partial: true });
    }
    let balance = OPENING_BALANCE;
    for (const { date, interest = 0, principal } of repayments.toSorted((a, b) => Date.parse(a.date) - Date.parse(b.date))) {
      const amount = principal + interest;
      balance -= amount;
      const transaction = await addTransaction(em, seeded, { amount: -amount, appuserCurrencyBalance: balance, date: new Date(date), status: 'BOOKED' });
      em.create(LoanRepaymentLink, {
        allocationSource: LoanAllocationSource.MANUAL,
        feeAmount: 0,
        interestAmount: interest,
        linkedByAppuserKey: seeded.appuser,
        loanKey: loan,
        paymentDate: new Date(date),
        principalAmount: principal,
        tenantKey: seeded.tenant,
        totalPaymentAmount: amount,
        transactionKey: transaction,
      }, { partial: true });
    }
    await em.flush();
    return {
      /** A booking in a currency with no rate: its amount is not known, and no balance is stored on it. */
      currentLoans: async (timeZone?: string) => (await new NetWorthService().getNetWorth(seeded.appuser, { timeZone })).liabilities.loans,
      spend: async (date: string) => {
        const booking = await addTransaction(em, seeded, { amount: -70, date: new Date(date), status: 'BOOKED' });
        await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = \'missing\' where "transaction_key" = ?', [booking.transactionKey]);
      },
      /** Each month from `first` to `last` as [month, assets, loans, net worth]. */
      months: async (timezone: string | undefined, first: string, last: string) => {
        const filters = { fromDate: monthRange(first, timezone ?? 'UTC').fromDate, timezone, toDate: monthRange(last, timezone ?? 'UTC').toDate };
        const { data } = await getNetWorthHistoryReport({ filters, tenant: seeded.tenant, user: seeded.appuser } as unknown as ReportServiceInput);
        return data.map((row) => [row.date.slice(0, 7), row.breakdown.assets, row.breakdown.liabilities, row.netWorth]);
      },
    };
  }

  it.each([
    // The web form stores a past day as local midnight.
    ['1 August at local midnight in Lisbon', 'Europe/Lisbon', '2026-07-31T23:00:00Z', 'after'],
    ['31 July at local midnight in Lisbon', 'Europe/Lisbon', '2026-07-30T23:00:00Z', 'before'],
    ['31 July, 20:00 in Honolulu', 'Pacific/Honolulu', '2026-08-01T06:00:00Z', 'before'],
    ['1 August at local midnight in Honolulu', 'Pacific/Honolulu', '2026-08-01T10:00:00Z', 'after'],
    ['31 July, 23:59 in UTC', 'UTC', '2026-07-31T23:59:00Z', 'before'],
    ['1 August, 00:01 in UTC', 'UTC', '2026-08-01T00:01:00Z', 'after'],
    ['1 August at local midnight in Tongatapu', 'Pacific/Tongatapu', '2026-07-31T11:00:00Z', 'after'],
    ['31 July, 23:59 in Tongatapu', 'Pacific/Tongatapu', '2026-07-31T10:59:00Z', 'before'],
    ['31 July, 23:59 in UTC, by a request that names no time zone', undefined, '2026-07-31T23:59:00Z', 'before'],
  ] as const)('counts 400 repaid on %s in one month', async (_name, timezone, date, side) => {
    const { currentLoans, months } = await household({ repayments: [{ date, principal: 400 }] });

    expect(await months(timezone, '2026-07', '2026-08')).toEqual([
      side === 'before' ? ['2026-07', 49_600, 9600, 40_000] : ['2026-07', 50_000, 10_000, 40_000],
      ['2026-08', 49_600, 9600, 40_000],
    ]);
    expect(await currentLoans()).toBe(9600);
  });

  it.each(['Pacific/Honolulu', 'UTC', 'Europe/Lisbon', 'Pacific/Tongatapu'])('counts a bank payment, which has a date and no time, on its own date in %s', async (timezone) => {
    const { months } = await household({ repayments: [{ date: '2026-07-31T00:00:00Z', principal: 400 }, { date: '2026-09-01T00:00:00Z', principal: 100 }] });

    expect(await months(timezone, '2026-06', '2026-09')).toEqual([
      ['2026-06', 50_000, 10_000, 40_000],
      ['2026-07', 49_600, 9600, 40_000],
      ['2026-08', 49_600, 9600, 40_000],
      ['2026-09', 49_500, 9500, 40_000],
    ]);
  });

  it.each(['Pacific/Honolulu', 'UTC', 'Europe/Lisbon', 'Pacific/Tongatapu'])('changes net worth by the interest alone in every month, whatever the hour, in %s', async (timezone) => {
    // Every hour for 16 hours on either side of each month's end, a clock change among them.
    const repayments = ['2026-04-01', '2026-08-01', '2026-09-01', '2026-11-01'].flatMap((monthStart, month) =>
      Array.from({ length: 33 }, (_, step) => ({
        date: new Date(Date.parse(monthStart) + (step - 16) * 3_600_000).toISOString(),
        interest: 1 + step / 4,
        principal: 10 + month + step,
      })));
    const { months } = await household({ repayments });
    const monthOf = ({ date }: Repayment) => (date.endsWith('T00:00:00.000Z') ? date.slice(0, 7) : getMonthKey(new Date(date), timezone));

    const found = await months(timezone, '2026-02', '2026-11');

    expect(found).toHaveLength(10);
    for (const [month, , loans, netWorth] of found) {
      const made = repayments.filter((repayment) => monthOf(repayment) <= String(month));
      expect([month, loans, netWorth]).toEqual([
        month,
        OPENING_PRINCIPAL - made.reduce((sum, { principal }) => sum + principal, 0),
        OPENING_BALANCE - OPENING_PRINCIPAL - made.reduce((sum, { interest }) => sum + interest, 0),
      ]);
    }
  });

  it('counts a paid-off loan until the day of its last repayment on the viewer\'s calendar', async () => {
    const { months } = await household({ repayments: [{ date: '2026-07-31T23:00:00Z', principal: 10_000 }], status: LoanStatus.PAID_OFF });

    expect(await months('Europe/Lisbon', '2026-07', '2026-08')).toEqual([['2026-07', 50_000, 10_000, 40_000], ['2026-08', 40_000, 0, 40_000]]);
  });

  it.each([
    ['a balance correction', { correction: { amount: 9000, day: '2026-08-01' } }, 'Europe/Lisbon', '2026-07-31T23:00:00Z', 10_000],
    ['a balance correction', { correction: { amount: 9000, day: '2026-08-01' } }, 'Pacific/Honolulu', '2026-08-01T06:00:00Z', 9600],
    ['the starting balance', { openedOn: '2026-08-01' }, 'Europe/Lisbon', '2026-07-31T23:00:00Z', 0],
  ])('ends on the debt shown today when %s falls on the repayment\'s day (%#)', async (_name, loan, timezone, date, july) => {
    const { currentLoans, months } = await household({ ...loan, repayments: [{ date, principal: 400 }] });

    const loans = (await months(timezone, '2026-07', '2026-08')).map(([, , owed]) => owed);

    expect(loans).toEqual([july, await currentLoans(timezone)]);
  });

  it.each([
    ['Pacific/Honolulu', '2026-08-01T10:00:00Z'],
    ['UTC', '2026-08-01T00:00:00Z'],
    ['Europe/Lisbon', '2026-07-31T23:00:00Z'],
    ['Pacific/Tongatapu', '2026-07-31T11:00:00Z'],
  ])('takes a repayment made on the loan\'s first day off the loan and the account in August, in %s', async (timezone, date) => {
    const { currentLoans, months } = await household({ openedOn: '2026-08-01', repayments: [{ date, principal: 400 }] });

    expect(await months(timezone, '2026-07', '2026-08')).toEqual([['2026-07', 50_000, 0, 50_000], ['2026-08', 49_600, 9600, 40_000]]);
    expect(await currentLoans(timezone)).toBe(9600);
  });

  it('keeps the months of a request that names no time zone as they were', async () => {
    const { currentLoans, months } = await household({ openedOn: '2026-08-01', repayments: [{ date: '2026-07-31T23:00:00Z', principal: 400 }] });

    expect(await months(undefined, '2026-07', '2026-08')).toEqual([['2026-07', 49_600, 0, 49_600], ['2026-08', 49_600, 10_000, 39_600]]);
    expect(await currentLoans()).toBe(10_000);
  });

  it('counts an evening repayment west of UTC on the account too when the next day\'s booking has no known amount', async () => {
    const { months, spend } = await household({ repayments: [{ date: '2026-07-10T00:00:00Z', principal: 100 }, { date: '2026-08-01T06:00:00Z', principal: 400 }] });
    await spend('2026-08-01T00:00:00Z');

    expect((await months('Pacific/Honolulu', '2026-07', '2026-07'))).toEqual([['2026-07', 49_500, 9500, 40_000]]);
  });
});
