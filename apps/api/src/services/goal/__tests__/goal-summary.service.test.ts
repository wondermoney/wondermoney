import { goalContribution } from '@wondermoney/shared/goal-contribution';
import { describe, expect, it, vi } from 'vitest';

import { buildGoalSummary as build, type GoalSummaryInput, remainingGoalDebt } from '../goal-summary.service';

/** A euro goal in a month where nothing was moved out of it or spent from it, unless the case says so. */
const buildGoalSummary = (input: Omit<GoalSummaryInput, 'contributedThisMonth' | 'currency' | 'spentThisMonth'> & Partial<GoalSummaryInput>) =>
  build({ contributedThisMonth: input.assignedThisMonth, currency: 'EUR', spentThisMonth: 0, ...input });

describe('buildGoalSummary', () => {
  it('counts deadline months in UTC when the host is west of UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    try {
      const summary = buildGoalSummary({
        assignedThisMonth: 0,
        availableAmount: 100,
        now: new Date('2025-12-31T12:00:00Z'),
        paused: false,
        spentAmount: 0,
        targetAmount: 1000,
        targetDate: new Date('2026-03-01T00:00:00Z'),
      });

      expect(summary.requiredMonthlyContribution).toBe(300);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('derives required contribution from target date and marks behind when assigned is short', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 100,
      availableAmount: 350,
      now: new Date('2024-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
      targetDate: new Date('2024-04-15T00:00:00.000Z'),
    });

    expect(
      result
    ).toEqual({
      assignedThisMonth: 100,
      availableAmount: 350,
      fundedHistorically: 350,
      monthlyShortfall: 150,
      progressPercentage: 35,
      remainingToTarget: 650,
      requiredMonthlyContribution: 250,
      spentAmount: 0,
      status: 'behind',
    });
  });

  it('marks goal as funded when available reaches target', () => {
    expect(
      buildGoalSummary({
        assignedThisMonth: 0,
        availableAmount: 1000,
        now: new Date('2024-01-15T00:00:00.000Z'),
        paused: false,
        spentAmount: 0,
        targetAmount: 1000,
      }).status,
    ).toBe('funded');
  });

  it('adds a debt projection with payoff date and paid-down progress for debt goals', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 0,
      debt: { annualInterestRateBps: 1200, currentBalance: 900, extraPayment: 0, minimumPayment: 100 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000, // original balance; 100 already paid down
    });

    expect(result.debtProjection).toBeDefined();
    expect(result.debtProjection?.paysOff).toBe(true);
    expect(result.debtProjection?.monthlyPayment).toBe(100);
    expect(result.debtProjection?.paidOffAmount).toBe(100);
    expect(result.debtProjection?.progressPercentage).toBe(10);
    expect(result.debtProjection?.currentBalance).toBe(900);
    expect(result.debtProjection?.payoffDate).not.toBeNull();
    expect(result.debtProjection?.totalInterest).toBeGreaterThan(0);
  });

  it('folds funded available amount into a debt goal\'s paid-off amount and remaining balance', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 500,
      debt: { annualInterestRateBps: 1200, currentBalance: null, extraPayment: 0, minimumPayment: 100 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    });

    // No reported balance; funded amount is the only payment tracked.
    expect(result.debtProjection?.paidOffAmount).toBe(500);
    expect(result.debtProjection?.progressPercentage).toBe(50);
    // Remaining balance for projection purposes is original - paidOff.
    expect(result.debtProjection?.currentBalance).toBe(500);
    // Summary progress also reflects the funding, matching the detail view.
    expect(result.progressPercentage).toBe(50);
  });

  it('combines user-reported balance reduction and funded amount in debt progress', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 300,
      debt: { annualInterestRateBps: 1200, currentBalance: 600, extraPayment: 0, minimumPayment: 100 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    });

    // user-reported: 1000 - 600 = 400 paid outside; funded: 300; total: 700.
    expect(result.debtProjection?.paidOffAmount).toBe(700);
    expect(result.debtProjection?.progressPercentage).toBe(70);
    expect(result.debtProjection?.currentBalance).toBe(300);
    expect(result).toMatchObject({ progressPercentage: 70, remainingToTarget: 300 });
  });

  it('keeps a debt with a remaining balance open after reserves reach its original amount', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 1000,
      debt: { currentBalance: 1250, minimumPayment: 100 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    });

    expect(result).toMatchObject({ progressPercentage: 75, remainingToTarget: 250, status: 'on_track' });
  });

  it('projects from the reported balance even when it grew past the original balance', () => {
    const { debtProjection } = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 50,
      debt: { currentBalance: 1250, minimumPayment: 100 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    });

    expect(debtProjection).toMatchObject({ currentBalance: 1200, months: 12, paidOffAmount: 0, progressPercentage: 0 });
  });

  it('flags a debt goal that never pays off', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 0,
      debt: { annualInterestRateBps: 2400, currentBalance: 1000, extraPayment: 0, minimumPayment: 15 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    });

    expect(result.debtProjection?.paysOff).toBe(false);
    expect(result.debtProjection?.months).toBeNull();
    expect(result.debtProjection?.payoffDate).toBeNull();
  });

  describe('a debt its payment never pays off', () => {
    // 2% a month on 1000 is 20, more than the 15 paid.
    const neverPaysOff = {
      assignedThisMonth: 0,
      availableAmount: 0,
      debt: { annualInterestRateBps: 2400, currentBalance: 1000, extraPayment: 0, minimumPayment: 15 },
      isDebt: true,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    };
    const offered = (summary: ReturnType<typeof buildGoalSummary>) =>
      goalContribution([{ currencyCode: 'EUR', goalKey: 1, name: 'Card', priority: 1, status: 'active', summary, targetAmount: 1000, type: 'debt_paydown' }], { availableToAssign: 1e6, isComplete: true, unconvertedAccounts: 0 }, 'EUR');

    it('is behind, with no shortfall and no contribution to suggest', () => {
      const summary = buildGoalSummary(neverPaysOff);
      expect(summary).toMatchObject({ monthlyShortfall: null, requiredMonthlyContribution: null, status: 'behind' });
      expect(offered(summary)).toBeNull();
    });

    it('stays behind once the month\u2019s share toward its target date is assigned', () => {
      const goal = { ...neverPaysOff, currency: 'EUR', targetDate: new Date('2026-10-31T00:00:00.000Z') };
      const required = buildGoalSummary(goal).requiredMonthlyContribution!;
      expect(required).toBeGreaterThan(0);
      const summary = buildGoalSummary({ ...goal, assignedThisMonth: required, availableAmount: required });
      expect(summary).toMatchObject({ monthlyShortfall: 0, status: 'behind' });
      expect(offered(summary)).toBeNull();
    });

    it('is behind with no payment at all, whatever its rate', () => {
      for (const annualInterestRateBps of [0, 2400]) {
        const { debtProjection, status } = buildGoalSummary({ ...neverPaysOff, debt: { annualInterestRateBps, currentBalance: 1000 } });
        expect({ paysOff: debtProjection?.paysOff, status }).toEqual({ paysOff: false, status: 'behind' });
      }
    });

    it('keeps the status of a paused goal and of one with nothing left to pay', () => {
      expect(buildGoalSummary({ ...neverPaysOff, paused: true }).status).toBe('paused');
      expect(buildGoalSummary({ ...neverPaysOff, debt: { ...neverPaysOff.debt, currentBalance: 0 } }).status).toBe('funded');
      expect(buildGoalSummary({ ...neverPaysOff, availableAmount: 1000 }).status).toBe('funded');
    });

    it('is on track as soon as the payment covers more than the interest', () => {
      expect(buildGoalSummary({ ...neverPaysOff, debt: { ...neverPaysOff.debt, minimumPayment: 20 } }).status).toBe('behind');
      expect(buildGoalSummary({ ...neverPaysOff, debt: { ...neverPaysOff.debt, extraPayment: 10 } }).status).toBe('on_track');
      expect(buildGoalSummary({ ...neverPaysOff, debt: { ...neverPaysOff.debt, annualInterestRateBps: 0 } }).status).toBe('on_track');
    });
  });

  it('omits debt projection for save-up goals', () => {
    const result = buildGoalSummary({
      assignedThisMonth: 0,
      availableAmount: 0,
      now: new Date('2026-01-15T00:00:00.000Z'),
      paused: false,
      spentAmount: 0,
      targetAmount: 1000,
    });

    expect(result.debtProjection).toBeUndefined();
  });

  it('keeps spent amount separate from available and tracks funded historically', () => {
    expect(
      buildGoalSummary({
        assignedThisMonth: 0,
        availableAmount: 700,
        now: new Date('2024-01-15T00:00:00.000Z'),
        paused: false,
        spentAmount: 300,
        targetAmount: 1000,
      }),
    ).toEqual({
      assignedThisMonth: 0,
      availableAmount: 700,
      fundedHistorically: 1000,
      monthlyShortfall: null,
      progressPercentage: 70,
      remainingToTarget: 300,
      requiredMonthlyContribution: null,
      spentAmount: 300,
      status: 'on_track',
    });
  });

  it('counts what is left to assign and what was funded in exact decimals', () => {
    const input = { availableAmount: 0.1, now: new Date('2024-01-15T00:00:00.000Z'), paused: false, spentAmount: 0.2, targetAmount: 1000 };

    expect(buildGoalSummary({ ...input, assignedThisMonth: 99.9, monthlyContributionTarget: 100.3 }))
      .toMatchObject({ fundedHistorically: 0.3, monthlyShortfall: 0.4 });
  });

  it('returns null contribution and shortfall without a target date', () => {
    expect(
      buildGoalSummary({
        assignedThisMonth: 0,
        availableAmount: 100,
        now: new Date('2024-01-15T00:00:00.000Z'),
        paused: false,
        spentAmount: 0,
        targetAmount: 1000,
      }),
    ).toMatchObject({
      monthlyShortfall: null,
      requiredMonthlyContribution: null,
      status: 'on_track',
    });
  });

  it('caps progress percentage at 100', () => {
    expect(
      buildGoalSummary({
        assignedThisMonth: 0,
        availableAmount: 1200,
        now: new Date('2024-01-15T00:00:00.000Z'),
        paused: false,
        spentAmount: 0,
        targetAmount: 1000,
      }).progressPercentage,
    ).toBe(100);
  });
});

describe('the amount a deadline needs this month', () => {
  const now = new Date('2026-12-10T00:00:00Z');
  const due = (targetDate: string) => ({ now, paused: false, spentAmount: 0, targetAmount: 1000, targetDate: new Date(targetDate) });

  it.each([
    { assigned: 0, shortfall: 1000, status: 'behind' },
    { assigned: 250, shortfall: 750, status: 'behind' },
    { assigned: 500, shortfall: 500, status: 'behind' },
    { assigned: 1000, shortfall: 0, status: 'funded' },
  ])('counts $assigned assigned toward 1000 due this month once', ({ assigned, shortfall, status }) => {
    expect(buildGoalSummary({ ...due('2026-12-31'), assignedThisMonth: assigned, availableAmount: assigned }))
      .toMatchObject({ monthlyShortfall: shortfall, requiredMonthlyContribution: 1000, status });
  });

  it('stays the same through the month as money is assigned', () => {
    // 200 was there when the month began: 800 to go over four months.
    for (const [assigned, shortfall, status] of [[0, 200, 'behind'], [150, 50, 'behind'], [200, 0, 'on_track'], [300, 0, 'on_track']] as const) {
      expect(buildGoalSummary({ ...due('2027-04-30'), assignedThisMonth: assigned, availableAmount: 200 + assigned }))
        .toMatchObject({ monthlyShortfall: shortfall, requiredMonthlyContribution: 200, status });
    }
  });

  it.each([
    { currency: 'JPY', required: 334 },
    { currency: 'EUR', required: 333.34 },
    { currency: 'KWD', required: 333.334 },
  ])('rounds up to the smallest $currency amount when the months do not divide it, and that amount meets it', ({ currency, required }) => {
    const goal = { ...due('2027-03-31'), currency };
    expect(buildGoalSummary({ ...goal, assignedThisMonth: 0, availableAmount: 0 }))
      .toMatchObject({ monthlyShortfall: required, requiredMonthlyContribution: required, status: 'behind' });
    expect(buildGoalSummary({ ...goal, assignedThisMonth: required, availableAmount: required }))
      .toMatchObject({ monthlyShortfall: 0, requiredMonthlyContribution: required, status: 'on_track' });
  });

  it.each(['JPY', 'EUR', 'KWD'])('is never still behind after the amount the clients suggest is assigned, in %s', (currency) => {
    const suggest = (summary: ReturnType<typeof buildGoalSummary>, targetAmount: number) =>
      goalContribution([{ currencyCode: currency, goalKey: 1, name: 'Trip', priority: 1, status: 'active', summary, targetAmount, type: 'save_up' }], { availableToAssign: 1e6, isComplete: true, unconvertedAccounts: 0 }, currency);

    for (const targetAmount of [1000, 999.99, 1234.5678]) {
      for (const already of [0, 0.0068, 7.77, 101.1234]) {
        for (const plan of [{ targetDate: new Date('2026-12-31') }, { targetDate: new Date('2027-03-31') }, { targetDate: new Date('2027-07-31') }, { monthlyContributionTarget: 123.4567 }]) {
          const goal = { currency, now, paused: false, spentAmount: 0, targetAmount, ...plan };
          const before = buildGoalSummary({ ...goal, assignedThisMonth: already, availableAmount: already });
          const amount = suggest(before, targetAmount)?.amount ?? 0;
          expect(amount).toBeGreaterThan(0);
          const assigned = already + amount;
          expect(buildGoalSummary({ ...goal, assignedThisMonth: assigned, availableAmount: assigned })).toMatchObject({ monthlyShortfall: 0 });
        }
      }
    }
  });

  it('does not count money moved back out as contributed', () => {
    expect(buildGoalSummary({ ...due('2026-12-31'), assignedThisMonth: 500, availableAmount: 200, contributedThisMonth: 200 }))
      .toMatchObject({ monthlyShortfall: 800, requiredMonthlyContribution: 1000, status: 'behind' });
  });

  it('is not lowered by spending what was assigned this month from a savings goal', () => {
    expect(buildGoalSummary({ ...due('2026-12-31'), assignedThisMonth: 500, availableAmount: 200, spentAmount: 300, spentThisMonth: 300 }))
      .toMatchObject({ monthlyShortfall: 500, progressPercentage: 20, requiredMonthlyContribution: 1000, status: 'behind' });
  });

  it('leaves a monthly target the person set as it is', () => {
    expect(buildGoalSummary({ ...due('2026-12-31'), assignedThisMonth: 100, availableAmount: 100, monthlyContributionTarget: 300 }))
      .toMatchObject({ monthlyShortfall: 200, requiredMonthlyContribution: 300, status: 'behind' });
  });

  it('counts a debt goal once too, before and after the money pays the debt', () => {
    const debt = { currentBalance: 1000, currentBalanceIncludesUntil: '2026-12-01T23:59:59.999+00:00' };
    const expected = { monthlyShortfall: 500, remainingToTarget: 500, requiredMonthlyContribution: 1000, status: 'behind' };
    expect(buildGoalSummary({ ...due('2026-12-31'), assignedThisMonth: 500, availableAmount: 500, debt: { ...debt, spending: [] }, isDebt: true })).toMatchObject(expected);
    expect(buildGoalSummary({ ...due('2026-12-31'), assignedThisMonth: 500, availableAmount: 0, debt: { ...debt, spending: [{ amount: 500, date: new Date('2026-12-05'), inBalanceWhenSpent: false, spent: 500, spentAt: new Date('2026-12-05') }] }, isDebt: true, spentAmount: 500, spentThisMonth: 500 })).toMatchObject(expected);
  });
});

describe('remainingGoalDebt', () => {
  const debt = { availableAmount: 0, currentBalance: 1000, currentBalanceEnteredAt: null, currentBalanceIncludesUntil: '2026-12-05T23:59:59.999+00:00', originalAmount: 1000 };
  const paid = (day: string, amount = 400) => ({ amount, date: new Date(day), inBalanceWhenSpent: null, spent: amount, spentAt: new Date(day) });

  it('takes off what was spent after the day the balance was entered, and what is reserved', () => {
    expect(remainingGoalDebt({ ...debt, availableAmount: 400, spending: [] })).toBe(600);
    expect(remainingGoalDebt({ ...debt, availableAmount: 0, spending: [paid('2026-12-06')] })).toBe(600);
    expect(remainingGoalDebt({ ...debt, availableAmount: 100, spending: [paid('2026-12-06')] })).toBe(500);
  });

  it.each(['2026-12-04', '2026-12-05'])('holds spending dated %s to be in the entered balance already', (day) => {
    expect(remainingGoalDebt({ ...debt, currentBalance: 600, spending: [paid(day)] })).toBe(600);
  });

  it.each([
    { included: ['2026-12-05T00:00:00Z', '2026-12-05T10:59:00Z'], later: ['2026-12-05T11:00:00Z', '2026-12-06T00:00:00Z'], offset: '+13:00' },
    { included: ['2026-12-05T00:00:00Z', '2026-12-06T02:59:00Z'], later: ['2026-12-06T00:00:00Z', '2026-12-06T03:00:00Z'], offset: '-03:00' },
  ])('ends the day where the balance was entered, at $offset, and reads a bank row by its date alone', ({ included, later, offset }) => {
    const owed = (date: string) => remainingGoalDebt({ ...debt, currentBalanceIncludesUntil: `2026-12-05T23:59:59.999${offset}`, spending: [paid(date)] });
    expect(included.map(owed)).toEqual([1000, 1000]);
    expect(later.map(owed)).toEqual([600, 600]);
  });

  it('holds what was spent when the balance was entered to be in it, whatever its date', () => {
    const entered = { ...debt, currentBalance: 600, currentBalanceEnteredAt: new Date('2026-12-05T18:00:00Z') };
    const spent = (spentAt: string) => remainingGoalDebt({ ...entered, spending: [{ ...paid('2026-12-07'), spentAt: new Date(spentAt) }] });
    expect(['2026-12-05T17:59:59Z', '2026-12-05T18:00:00Z', '2026-12-05T18:00:01Z'].map(spent)).toEqual([600, 600, 200]);
  });

  it('never goes below zero', () => {
    expect(remainingGoalDebt({ ...debt, availableAmount: 700, spending: [paid('2026-12-06')] })).toBe(0);
  });

  it('uses the original amount and all spending without an entered balance', () => {
    expect(remainingGoalDebt({ ...debt, availableAmount: 50, currentBalance: null, currentBalanceIncludesUntil: null, spending: [paid('2020-01-01'), paid('2026-12-06', 100)] })).toBe(450);
  });

  it('counts the larger of the lowered balance and the spending when the day is unknown', () => {
    const legacy = { ...debt, currentBalanceIncludesUntil: null };
    expect(remainingGoalDebt({ ...legacy, spending: [paid('2026-12-06')] })).toBe(600);
    expect(remainingGoalDebt({ ...legacy, currentBalance: 600, spending: [paid('2026-12-06')] })).toBe(600);
    expect(remainingGoalDebt({ ...legacy, availableAmount: 100, currentBalance: 300, spending: [paid('2026-12-06')] })).toBe(200);
  });

  it('keeps a debt that grew past its original amount, when the day is unknown', () => {
    const grown = { ...debt, currentBalance: 1250, currentBalanceIncludesUntil: null };
    expect(remainingGoalDebt({ ...grown, spending: [] })).toBe(1250);
    expect(remainingGoalDebt({ ...grown, spending: [paid('2026-12-06', 100)] })).toBe(1150);
  });
});
