import { describe, expect, it } from 'vitest';

import { addExpenseGroupMemberRequestSchema, recordSettlementRequestSchema, updateExpenseGroupMemberRequestSchema } from '../expense-group';

describe('updateExpenseGroupMemberRequestSchema', () => {
  const params = { groupId: 1, memberId: 2 };

  it('lets a name-only update preserve the existing email', () => {
    expect(updateExpenseGroupMemberRequestSchema.parse({ body: { name: 'Alice' }, params }).body).toEqual({ name: 'Alice' });
  });

  it.each([null, ''])('allows explicitly clearing an email with %j', (email) => {
    expect(updateExpenseGroupMemberRequestSchema.parse({ body: { email }, params }).body).toEqual({ email: null });
  });
});

describe('addExpenseGroupMemberRequestSchema', () => {
  it('uses null for a new member with no email', () => {
    expect(addExpenseGroupMemberRequestSchema.parse({ body: { name: 'Alice' }, params: { groupId: 1 } }).body.email).toBeNull();
  });
});

describe('recordSettlementRequestSchema', () => {
  const request = (settledOn: string) => ({
    body: { amount: 25, fromMemberId: 1, settledOn, toMemberId: 2 },
    params: { groupId: 1 },
  });

  it.each(['0000-01-01', '2026-02-29', '2026-02-31', '2026-04-31'])('rejects the unsupported date %s', (date) => {
    expect(recordSettlementRequestSchema.safeParse(request(date)).success).toBe(false);
  });

  it.each(['0001-01-01', '2028-02-29'])('preserves the valid date %s', (date) => {
    expect(recordSettlementRequestSchema.parse(request(date)).body.settledOn).toBe(date);
  });
});
