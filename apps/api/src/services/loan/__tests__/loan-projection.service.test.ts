import { describe, expect, it } from 'vitest';

import { buildGoalSummary } from '@service/goal/goal-summary.service';
import { roundDisplay } from '@utils/money';

import { buildAmortizationSchedule } from '../amortization-schedule';
import { buildLoanProjection, type LoanProjectionInput } from '../loan-projection.service';
import { LoanAmortizationMethod } from '../loan-types';
import { projectPayoff } from '../payoff-projection';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function contractPaymentFor(input: LoanProjectionInput): number {
  return buildAmortizationSchedule({
    annualInterestRateBps: input.annualInterestRateBps,
    firstPaymentDate: input.firstPaymentDate,
    method: input.amortizationMethod,
    principal: input.originalPrincipal,
    termMonths: input.termMonths,
  }).rows[0]?.payment ?? 0;
}

function terms(overrides: Partial<LoanProjectionInput> = {}): LoanProjectionInput {
  return {
    amortizationMethod: LoanAmortizationMethod.FRENCH,
    annualInterestRateBps: 1200,
    extraPayment: 0,
    firstPaymentDate: day('2026-02-15'),
    frequency: 'monthly',
    now: day('2026-01-01'),
    originalPrincipal: 1000,
    outstandingPrincipal: 1000,
    startDate: day('2026-01-01'),
    termMonths: 12,
    ...overrides,
  };
}

describe('buildLoanProjection', () => {
  it('uses the regular due day for a projection beginning in a short month', () => {
    const projection = buildLoanProjection(terms({
      annualInterestRateBps: 0,
      extraPayment: 25,
      firstPaymentDate: day('2026-02-28'),
      paymentDayOfMonth: 31,
      termMonths: 3,
    }));

    expect(projection.payoffDate).toBe('2026-04-30');
    expect(projection.series.map(({ date }) => date.slice(0, 10))).toEqual([
      '2026-01-01', '2026-02-28', '2026-03-31', '2026-04-30',
    ]);
  });

  it('with no extra matches the shared goal projection for the same balance, rate and payment', () => {
    const input = terms();
    const contractPayment = contractPaymentFor(input);

    const projection = buildLoanProjection(input);
    const goal = projectPayoff({
      annualInterestRateBps: input.annualInterestRateBps,
      balance: input.outstandingPrincipal,
      monthlyPayment: contractPayment,
    });

    expect(projection.paysOff).toBe(true);
    expect(projection.months).toBe(goal.months);
    expect(projection.totalInterest).toBe(goal.totalInterest);
    expect(projection.monthsSaved).toBe(0);
    expect(projection.interestSaved).toBe(0);

    // The debt-goal summary is the other caller of the same engine.
    const summary = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 0,
      contributedThisMonth: 0,
      currency: 'EUR',
      debt: {
        annualInterestRateBps: input.annualInterestRateBps,
        currentBalance: input.outstandingPrincipal,
        extraPayment: 0,
        minimumPayment: contractPayment,
      },
      isDebt: true,
      now: input.now,
      paused: false,
      spentAmount: 0,
      spentThisMonth: 0,
      targetAmount: input.outstandingPrincipal,
    });
    expect(projection.months).toBe(summary.debtProjection?.months);
    expect(projection.totalInterest).toBe(summary.debtProjection?.totalInterest);
  });

  it('shortens the payoff and saves interest with a monthly extra', () => {
    const baseline = buildLoanProjection(terms());
    const withExtra = buildLoanProjection(terms({ extraPayment: 100 }));

    expect(baseline.paysOff).toBe(true);
    expect(withExtra.paysOff).toBe(true);
    const baselineMonths = baseline.months ?? 0;
    const extraMonths = withExtra.months ?? 0;
    expect(extraMonths).toBeLessThan(baselineMonths);
    expect(withExtra.monthsSaved).toBe(baselineMonths - extraMonths);
    expect(withExtra.interestSaved).toBeGreaterThan(0);
    expect(withExtra.interestSaved).toBeCloseTo(baseline.totalInterest - withExtra.totalInterest, 2);
  });

  it('applies a one-off extra at the start date and leaves earlier months on the baseline', () => {
    const baseline = buildLoanProjection(terms());
    const oneOff = buildLoanProjection(terms({ extraPayment: 400, frequency: 'one-off', startDate: day('2026-05-01') }));

    expect(oneOff.paysOff).toBe(true);
    const baselineMonths = baseline.months ?? 0;
    const oneOffMonths = oneOff.months ?? 0;
    expect(oneOffMonths).toBeLessThan(baselineMonths);
    expect(oneOff.monthsSaved).toBe(baselineMonths - oneOffMonths);
    expect(oneOff.interestSaved).toBeGreaterThan(0);

    // Before the start date the two lines are identical; after it the extra line is lower.
    const before = oneOff.series.filter((point) => point.date < '2026-05-01');
    expect(before.length).toBeGreaterThan(0);
    for (const point of before) expect(point.withExtraBalance).toBe(point.baselineBalance);
    expect(oneOff.series.some((point) => point.withExtraBalance < point.baselineBalance)).toBe(true);
  });

  it('applies a one-off extra immediately when the start date is not in the future', () => {
    const input = terms({ extraPayment: 400, frequency: 'one-off', startDate: day('2026-01-01') });
    const oneOff = buildLoanProjection(input);
    const reduced = projectPayoff({
      annualInterestRateBps: input.annualInterestRateBps,
      balance: input.outstandingPrincipal - 400,
      monthlyPayment: contractPaymentFor(input),
    });

    expect(oneOff.paysOff).toBe(true);
    expect(oneOff.months).toBe(reduced.months);
    expect(oneOff.totalInterest).toBe(reduced.totalInterest);
  });

  it('reports that the loan never pays off when the payment is below the monthly interest', () => {
    // 1000 @ 24% APR => 20 monthly interest; a stored payment of 15 never clears it.
    const projection = buildLoanProjection(terms({ annualInterestRateBps: 2400, contractPayment: 15 }));

    expect(projection.paysOff).toBe(false);
    expect(projection.reason).toBe('PAYMENT_BELOW_INTEREST');
    expect(projection.months).toBeNull();
    expect(projection.payoffDate).toBeNull();
    expect(projection.series).toEqual([]);
  });

  describe('a variable-rate loan whose rate rises from 5% to 10% after a year', () => {
    const ratePeriods = [{ annualInterestRateBps: 1000, effectiveDate: day('2027-02-01') }];
    const variable = (overrides: Partial<LoanProjectionInput> = {}) => terms({
      annualInterestRateBps: 500,
      firstPaymentDate: day('2026-02-01'),
      now: day('2026-01-01'),
      originalPrincipal: 100_000,
      outstandingPrincipal: 100_000,
      ratePeriods,
      startDate: day('2026-01-01'),
      termMonths: 360,
      ...overrides,
    });

    it('with no extra pays the contract schedule\'s resized instalments and matures on time', () => {
      const contract = buildAmortizationSchedule({
        annualInterestRateBps: 500,
        firstPaymentDate: day('2026-02-01'),
        method: LoanAmortizationMethod.FRENCH,
        principal: 100_000,
        ratePeriods,
        termMonths: 360,
      });
      expect(contract.rows[11]?.payment).toBe(536.82);
      expect(contract.rows[12]?.payment).toBe(865.86);

      const projection = buildLoanProjection(variable());

      expect(projection.paysOff).toBe(true);
      expect(projection.reason).toBeNull();
      expect(projection.payoffDate).toBe('2056-01-01');
      expect(projection.aheadOrBehindMonths).toBe(0);
      // Month 13 is the first one paid at the resized instalment.
      const [before, after] = [projection.series[12], projection.series[13]];
      expect(roundDisplay((before?.baselineBalance ?? 0) - (after?.baselineBalance ?? 0))).toBeGreaterThan(869.46 - 820);
    });

    it('resizes the stored payment when the rate changes rather than holding it below the new interest', () => {
      const projection = buildLoanProjection(variable({ contractPayment: 536.82 }));

      expect(projection.paysOff).toBe(true);
      expect(projection.payoffDate).toBe('2056-01-01');
    });

    it('holds an explicit fixed payment when no rate change is ahead, so one below the interest never pays off', () => {
      const projection = buildLoanProjection(variable({ contractPayment: 400, ratePeriods: [] }));

      expect(projection.paysOff).toBe(false);
      expect(projection.reason).toBe('PAYMENT_BELOW_INTEREST');
    });
  });

  it('compares the projected payoff with the contract maturity', () => {
    const baseline = buildLoanProjection(terms());
    // The contract matures at the last instalment, 2027-01-15; the baseline is the contract.
    expect(baseline.aheadOrBehindMonths).toBe(0);

    const withExtra = buildLoanProjection(terms({ extraPayment: 100 }));
    expect(withExtra.aheadOrBehindMonths).toBeGreaterThan(0);
  });
});
