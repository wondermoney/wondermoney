import { describe, expect, it } from 'vitest';

import { createInstallmentPlanRequestSchema, linkInstallmentRequestSchema, updateInstallmentPlanRequestSchema } from '../installment-plan';

describe('installment plan amount validation', () => {
  const body = { accountKey: 3, description: 'Laptop', installmentCount: 6, purchaseDate: '2026-03-01' };
  const params = { installmentPlanId: '4' };

  it.each([true, [120]])('rejects a purchase total sent as %j', (totalAmount) => {
    expect(createInstallmentPlanRequestSchema.safeParse({ body: { ...body, totalAmount } }).success).toBe(false);
    expect(updateInstallmentPlanRequestSchema.safeParse({ body: { totalAmount }, params }).success).toBe(false);
  });

  it.each([120.5, '120.50'])('accepts a decimal purchase total sent as %j', (totalAmount) => {
    expect(createInstallmentPlanRequestSchema.parse({ body: { ...body, totalAmount } }).body.totalAmount).toBe(120.5);
  });
});

describe('installment counts and numbers', () => {
  const body = { accountKey: 3, description: 'Laptop', purchaseDate: '2026-03-01', totalAmount: 120 };
  const params = { installmentPlanId: '4' };

  it('only accepts an integer amount of installments', () => {
    for (const installmentCount of [[6], '0x6', '1e1']) {
      expect(createInstallmentPlanRequestSchema.safeParse({ body: { ...body, installmentCount } }).success).toBe(false);
      expect(updateInstallmentPlanRequestSchema.safeParse({ body: { installmentCount }, params }).success).toBe(false);
    }
    expect(createInstallmentPlanRequestSchema.parse({ body: { ...body, installmentCount: '6' } }).body.installmentCount).toBe(6);
  });

  it('does not convert a boolean position into a link to the first installment', () => {
    const value = { ...body, installmentCount: 6, links: [{ installmentNumber: true, transactionKey: 11 }] };
    expect(createInstallmentPlanRequestSchema.safeParse({ body: value }).success).toBe(false);
    expect(linkInstallmentRequestSchema.safeParse({ body: { transactionKey: 11 }, params: { ...params, installmentNumber: '0x1' } }).success).toBe(false);
  });
});
