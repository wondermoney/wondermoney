import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addCategory, addMerchant, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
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
    answerTo: async (body: object) => {
      const response = await member.patch(path).send(body);
      expect(response.status).toBe(200);
      return (response.body as { recurringSeries: unknown }).recurringSeries;
    },
    category: (name: string) => addCategory(em, home, name),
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

describe('the answer to a change', () => {
  // As strict as the phone app's contract (`recurringItemSchema`): without the currency's code or the
  // category's name the app reports a change that was saved as one it could not verify.
  const id = z.number().int().positive();
  const text = z.string().min(1).max(255);
  const figure = z.number().nullish();
  const score = z.number().min(0).max(100);
  const day = z.iso.datetime().nullish();
  const payment = z.object({
    accountKey: z.object({ accountKey: id }).nullish(),
    amountType: z.enum(['fixed', 'variable']),
    averageAmount: figure,
    cadence: z.enum(['biweekly', 'monthly', 'quarterly', 'weekly', 'yearly']),
    cadenceConfidence: score,
    category: z.object({ bgColor: z.string().nullish(), categoryKey: id, icon: z.string().nullish(), isSystemCategory: z.boolean(), name: text, textColor: z.string().nullish() }).nullish(),
    confidenceScore: score,
    currency: z.object({ code: z.string().regex(/^[A-Z]{3}$/), currencyKey: id }),
    displayName: text,
    expectedAmount: figure,
    expectedAmountMax: figure,
    expectedAmountMin: figure,
    lastAmount: figure,
    lastSeenAt: day,
    nextExpectedAt: day,
    normalizedMerchantKey: text,
    occurrenceCount: z.number().int().nonnegative(),
    recurringSeriesKey: id,
    source: z.enum(['detected', 'user_created']),
    status: z.enum(['candidate', 'confirmed', 'dismissed', 'ended', 'paused']),
    type: z.enum(['bill', 'subscription']),
  });

  it('describes the payment as the list does, whatever was changed', async () => {
    const found = await detectedPayment();
    const { categoryKey } = await found.category('Sport');
    const changes: [object, null | string][] = [
      [{ displayName: 'Gym' }, null],
      [{ categoryKey }, 'Sport'],
      [{ expectedAmount: 32.5 }, 'Sport'],
      [{ status: 'dismissed' }, 'Sport'],
      [{ status: 'candidate' }, 'Sport'],
      [{ categoryKey: null }, null],
    ];
    for (const [change, category] of changes) {
      const answer = payment.parse(await found.answerTo(change));

      expect(answer.category?.name ?? null).toBe(category);
      expect(payment.parse(await found.read())).toEqual(answer);
    }
  });
});
