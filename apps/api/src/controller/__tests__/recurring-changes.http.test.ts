import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, currencyFor, seedHousehold, type StatusName } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { HouseholdRole } from '@entity/AppuserTenant';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { FxStatus, Transaction } from '@entity/Transaction';
import recurringRoutes from '@route/recurring';
import { RecurringAmountType, RecurringSeriesStatus } from '@service/recurring/recurring-types';

const db = useTestDatabase();
useRequestContextEm(db);
const http = tenantHttp('/v1/recurring', recurringRoutes);

async function fixture() {
  const em = db.em();
  const home = await seedHousehold(em);
  const account = await addAccount(em, home, { isPrivate: true });
  const series = em.create(RecurringSeries, {
    accountKey: account, currencyKey: home.currency, displayName: 'Power', normalizedMerchantKey: 'power',
    status: RecurringSeriesStatus.confirmed, tenantKey: home.tenant,
  }, { partial: true });
  const pay = async (monthsAgo: number, amount: number, options: { currency?: string; hidden?: boolean; status?: StatusName } = {}) => {
    const now = new Date();
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
    const transactionKey = await addTransaction(em, home, {
      account, amount, currency: await currencyFor(em, options.currency ?? 'EUR'), date, hidden: options.hidden, status: options.status ?? 'BOOKED',
    });
    em.create(RecurringOccurrence, { amount: 99, occurrenceDate: date, recurringSeriesKey: series, transactionKey }, { partial: true });
    await em.flush();
    return date.toISOString();
  };
  const read = async (user = home.appuser) => {
    const response = await http.as(user).get('/v1/recurring?includeChargeChanges=true');
    expect(response.status).toBe(200);
    return (response.body as { items: { chargeChange?: { id: string } }[] }).items[0]?.chargeChange;
  };
  return { account, em, home, pay, read, series };
}

describe('settled charges in Bills & subscriptions', () => {
  it('orders by payment date, ignores pending, expired, hidden and refund rows, and scopes a repeatable dismissal to the reader and charge', async () => {
    const { account, em, home, pay, read } = await fixture();
    const latest = await pay(5, -22);
    const previous = await pay(6, -20);
    await pay(4, 22);
    await pay(3, -50, { status: 'PENDING' });
    await pay(2, -60, { status: 'EXPIRED' });
    await pay(1, -70, { hidden: true });
    const first = await read();
    expect(first).toEqual({
      currency: 'EUR', id: expect.stringMatching(/^[a-f0-9]{64}$/),
      latest: { amount: 22, date: latest }, previous: { amount: 20, date: previous },
    });
    expect(await read()).toEqual(first);
    const viewer = await addPartner(em, home, { role: HouseholdRole.VIEWER });
    expect(await read(viewer)).toBeUndefined();
    const share = await addShare(em, home, account, viewer);
    const shared = await read(viewer);
    expect(shared).toEqual({ ...first, id: expect.any(String) });
    expect(shared?.id).not.toBe(first?.id);
    em.remove(share);
    await em.flush();
    expect(await read(viewer)).toBeUndefined();
    expect(await read((await seedHousehold(em)).appuser)).toBeUndefined();
    await pay(0, -18);
    // A long gap is not evidence of adjacent payments.
    expect(await read()).toBeUndefined();
  });

  it.each([[10, 11.99], [100, 109.99], [35, 35]])('leaves out %s to %s unless both thresholds hold', async (before, after) => {
    const { pay, read } = await fixture();
    await pay(1, -before);
    await pay(0, -after);
    expect(await read()).toBeUndefined();
  });

  it('skips routine variation but shows a drop outside the confirmed range and a distinct later charge', async () => {
    const { em, pay, read, series } = await fixture();
    series.amountType = RecurringAmountType.variable;
    series.expectedAmountMin = 20;
    series.expectedAmountMax = 40;
    await pay(3, -20);
    await pay(2, -35);
    expect(await read()).toBeUndefined();
    await pay(1, -18);
    const drop = await read();
    expect(drop).toMatchObject({ latest: { amount: 18 }, previous: { amount: 35 } });
    await pay(0, -50);
    const rise = await read();
    expect(rise).toMatchObject({ latest: { amount: 50 } });
    expect(rise?.id).not.toBe(drop?.id);
    for (const status of [RecurringSeriesStatus.paused, RecurringSeriesStatus.ended, RecurringSeriesStatus.dismissed, RecurringSeriesStatus.candidate]) {
      series.status = status;
      await em.flush();
      expect(await read()).toBeUndefined();
    }
  });

  it('accepts a verified conversion but never an estimated one or a closed account', async () => {
    const { account, em, home, pay, read } = await fixture();
    await pay(1, -20);
    await pay(0, -40, { currency: 'USD' });
    const payment = await em.findOneOrFail(Transaction, { accountKey: account, settlementAmount: -40 });
    payment.appuserCurrencyKey = home.currency;
    payment.appuserSettlementAmount = -35;
    payment.fxStatus = FxStatus.PROVISIONAL;
    await em.flush();
    expect(await read()).toBeUndefined();
    payment.fxStatus = FxStatus.EXACT;
    await em.flush();
    expect(await read()).toMatchObject({ currency: 'EUR', latest: { amount: 35 } });
    const plain = await http.as(home.appuser).get('/v1/recurring');
    expect((plain.body as { items: unknown[] }).items[0]).not.toHaveProperty('chargeChange');
    account.closed = true;
    await em.flush();
    expect(await read()).toBeUndefined();
  });

  it('does not cherry-pick around insufficient, mixed-currency or ambiguous cycles', async () => {
    const { pay, read } = await fixture();
    await pay(3, -10);
    expect(await read()).toBeUndefined();
    await pay(2, -20, { currency: 'USD' });
    await pay(1, -30);
    expect(await read()).toBeUndefined();
    await pay(1, -30);
    expect(await read()).toBeUndefined();
    await pay(0, -42);
    expect(await read()).toBeUndefined();
  });
});
