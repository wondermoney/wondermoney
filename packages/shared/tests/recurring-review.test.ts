import { expect, test } from 'vitest';

import { chargeReviews } from '../lib/recurring-review';

const account = { accountKey: 3, accountName: 'Household', myAccess: 'owner' };
const item = {
  status: 'confirmed', accountKey: { accountKey: 3 },
  chargeChange: {
    currency: 'EUR', id: 'a'.repeat(64),
    latest: { amount: 35, date: '2026-03-01T00:00:00.000Z' },
    previous: { amount: 30, date: '2026-02-01T00:00:00.000Z' },
  },
};

test('a change stays inspectable for read-only access and vanishes on lost access, closure or status change', () => {
  for (const myAccess of ['owner', 'write', 'read']) {
    expect(chargeReviews([item], [{ ...account, myAccess }])).toHaveLength(1);
  }
  expect(chargeReviews([item], [{ ...account, accountKey: 4 }])).toEqual([]);
  expect(chargeReviews([item], [{ ...account, closed: true }])).toEqual([]);
  expect(chargeReviews([item], [{ ...account, myAccess: 'unknown' }])).toEqual([]);
  expect(chargeReviews([{ ...item, status: 'paused' }], [account])).toEqual([]);
});

test('the most recent change leads, irrespective of list order or repeated results', () => {
  const change = item.chargeChange;
  const newer = { ...item, chargeChange: {
    ...change, id: 'b'.repeat(64), previous: change.latest, latest: { amount: 22, date: '2026-04-01T00:00:00.000Z' },
  } };
  for (const items of [[item, newer, item], [newer, item, newer]]) {
    expect(chargeReviews(items, [account]).map((review) => review.item)).toEqual([newer, item]);
  }
});

test('a server without comparisons or with an invalid date supplies no review', () => {
  expect(chargeReviews([{ status: 'confirmed', accountKey: item.accountKey }], [account])).toEqual([]);
  const invalid = { ...item.chargeChange, latest: { amount: 35, date: 'invalid' } };
  expect(chargeReviews([{ ...item, chargeChange: invalid }], [account])).toEqual([]);
});
