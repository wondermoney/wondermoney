import { describe, expect, it } from 'vitest';

import { createInstallmentPlanRequestSchema, updateInstallmentPlanRequestSchema } from '../installment-plan';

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
