import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import recurringRoutes from '@route/recurring';
import { detectRecurringCandidatesForTenant } from '@service/recurring/recurring-detection.service';

const db = useTestDatabase();
useRequestContextEm(db);
const http = tenantHttp('/v1/recurring', recurringRoutes);

const correction = { cadence: 'quarterly', displayName: 'Gym', expectedAmount: 32.5, type: 'subscription' };

/** A household whose three monthly charges were detected, and what its member does with the payment found. */
async function detectedPayment() {
  const em = db.em();
  const home = await seedHousehold(em);
  const account = await addAccount(em, home);
  const merchant = await addMerchant(em, home, 'SPORTS CLUB 0042');
  const now = new Date();
  for (const monthsAgo of [3, 2, 1]) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 5));
    await addTransaction(em, home, { account, amount: -30, date, merchant, status: 'BOOKED' });
  }
  const member = http.as(home.appuser);
  const detect = () => detectRecurringCandidatesForTenant(home.tenant.tenantKey);
  const read = async () => {
    const { items } = (await member.get('/v1/recurring')).body as { items: { recurringSeriesKey: number }[] };
    expect(items).toHaveLength(1);
    return items[0] as { recurringSeriesKey: number };
  };
  await detect();
  const found = await read();
  expect(found).toMatchObject({ cadence: 'monthly', expectedAmount: 30, status: 'candidate' });
  const path = `/v1/recurring/${found.recurringSeriesKey}`;
  return {
    detect,
    dismiss: async () => { expect((await member.post(`${path}/dismiss`)).status).toBe(200); },
    read,
    update: async (body: object) => { expect((await member.patch(path).send(body)).status).toBe(200); },
  };
}

describe('corrections to a detected recurring payment', () => {
  it('outlast the next detection when the correction also confirms the payment', async () => {
    const payment = await detectedPayment();

    await payment.update({ ...correction, status: 'confirmed' });
    await payment.detect();

    expect(await payment.read()).toMatchObject({ ...correction, status: 'confirmed' });
  });

  it('outlast the next detection when the payment was dismissed since and is restored as confirmed', async () => {
    const payment = await detectedPayment();

    await payment.update({ ...correction, status: 'confirmed' });
    await payment.dismiss();
    await payment.update({ status: 'confirmed' });
    await payment.detect();

    expect(await payment.read()).toMatchObject({ ...correction, status: 'confirmed' });
  });
});
