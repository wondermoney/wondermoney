import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import type { Currency } from '@entity/Currency';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { RecurringAmountType, RecurringCadence, RecurringOccurrenceMatchStatus, RecurringSeriesSource, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';
import { BadRequestError } from '@utils/errors';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { confirmRecurringSeries, getRecurringOccurrences, updateRecurringSeries } from '../recurring';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

interface SeedSeriesInput {
  account?: Account;
  currencyKey: Currency;
  displayName: string;
  nextExpectedAt: Date;
  status?: RecurringSeriesStatus;
  tenantKey: Tenant;
}

async function addSeries(em: EntityManager, input: SeedSeriesInput) {
  const series = em.create(RecurringSeries, {
    accountKey: input.account,
    amountType: RecurringAmountType.fixed,
    cadence: RecurringCadence.monthly,
    cadenceConfidence: 100,
    confidenceScore: 100,
    currencyKey: input.currencyKey,
    detectionVersion: 1,
    displayName: input.displayName,
    expectedAmount: 20,
    nextExpectedAt: input.nextExpectedAt,
    normalizedMerchantKey: input.displayName.toLowerCase(),
    occurrenceCount: 1,
    source: RecurringSeriesSource.detected,
    status: input.status ?? RecurringSeriesStatus.confirmed,
    tenantKey: input.tenantKey,
    type: RecurringSeriesType.bill,
  }, { partial: true });
  await em.flush();
  return series;
}

describe('GET /v1/recurring/occurrences', () => {
  const db = useTestDatabase();

  it('returns confirmed series occurrences and hides another member\'s private account', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const shared = await addAccount(em, owner, { name: 'Shared' });
    const privateAccount = await addAccount(em, owner, { isPrivate: true, name: 'Owner private' });
    const currencyKey = owner.currency;

    const sharedSeries = await addSeries(em, { account: shared, currencyKey, displayName: 'Shared rent', nextExpectedAt: day('2026-03-10'), tenantKey: owner.tenant });
    await addSeries(em, { account: privateAccount, currencyKey, displayName: 'Private gym', nextExpectedAt: day('2026-03-12'), tenantKey: owner.tenant });
    await addSeries(em, { account: shared, currencyKey, displayName: 'Unconfirmed', nextExpectedAt: day('2026-03-14'), status: RecurringSeriesStatus.candidate, tenantKey: owner.tenant });
    const privateCharge = await addTransaction(em, owner, { account: privateAccount, amount: -67, date: day('2026-03-10'), status: 'BOOKED' });
    em.create(RecurringOccurrence, {
      amount: 67,
      currencyKey,
      matchStatus: RecurringOccurrenceMatchStatus.matched,
      occurrenceDate: day('2026-03-10'),
      recurringSeriesKey: sharedSeries,
      transactionKey: privateCharge,
    }, { partial: true });
    await em.flush();

    setTenantContext(DI.em, { appuserKey: partner.appuserKey, tenantKey: owner.tenant.tenantKey });
    const json = vi.fn();
    await getRecurringOccurrences(
      Object.assign(mockReq({ query: { from: '2026-03-01', to: '2026-03-31' } }), { appuser: partner, tenant: owner.tenant }),
      mockRes({ json }),
    );

    const body = json.mock.calls[0]?.[0] as { items: { name: string; status: string }[] };
    expect(body.items.map((item) => item.name)).toEqual(['Shared rent']);
    expect(body.items[0]).toMatchObject({ expectedAmount: 20, status: 'overdue' });
  });

  it('returns a private account\'s series to its owner', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const privateAccount = await addAccount(em, owner, { isPrivate: true });
    await addSeries(em, { account: privateAccount, currencyKey: owner.currency, displayName: 'Private gym', nextExpectedAt: day('2026-03-12'), tenantKey: owner.tenant });

    setTenantContext(DI.em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });
    const json = vi.fn();
    await getRecurringOccurrences(
      Object.assign(mockReq({ query: { from: '2026-03-01', to: '2026-03-31' } }), { appuser: owner.appuser, tenant: owner.tenant }),
      mockRes({ json }),
    );

    const body = json.mock.calls[0]?.[0] as { items: { name: string }[] };
    expect(body.items.map((item) => item.name)).toEqual(['Private gym']);
  });

  it('marks a matched occurrence paid with its amount and currency', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const shared = await addAccount(em, owner);
    const series = await addSeries(em, { account: shared, currencyKey: owner.currency, displayName: 'Internet', nextExpectedAt: day('2026-03-10'), tenantKey: owner.tenant });
    em.create(RecurringOccurrence, {
      amount: 39.9,
      currencyKey: owner.currency,
      matchStatus: RecurringOccurrenceMatchStatus.matched,
      occurrenceDate: day('2026-03-10'),
      recurringSeriesKey: series,
    }, { partial: true });
    await em.flush();

    setTenantContext(DI.em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });
    const json = vi.fn();
    await getRecurringOccurrences(
      Object.assign(mockReq({ query: { from: '2026-03-01', to: '2026-03-31' } }), { appuser: owner.appuser, tenant: owner.tenant }),
      mockRes({ json }),
    );

    const body = json.mock.calls[0]?.[0] as { items: Record<string, unknown>[] };
    expect(body.items[0]).toMatchObject({ currency: 'EUR', expectedAmount: 39.9, name: 'Internet', status: 'paid' });
  });

  it('marks a bill overdue when its linked charge expires and paid again if it books', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const date = day('2026-03-10');
    const series = await addSeries(em, { account: owner.account, currencyKey: owner.currency, displayName: 'Internet', nextExpectedAt: date, tenantKey: owner.tenant });
    const payment = await addTransaction(em, owner, { amount: -39.9, date, status: 'PENDING' });
    em.create(RecurringOccurrence, {
      amount: 39.9,
      currencyKey: owner.currency,
      matchStatus: RecurringOccurrenceMatchStatus.matched,
      occurrenceDate: date,
      recurringSeriesKey: series,
      transactionKey: payment,
    }, { partial: true });
    await em.flush();

    setTenantContext(DI.em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });
    const readItems = async () => {
      const json = vi.fn();
      await getRecurringOccurrences(
        Object.assign(mockReq({ query: { from: '2026-03-01', to: '2026-03-31' } }), { appuser: owner.appuser, tenant: owner.tenant }),
        mockRes({ json }),
      );
      return (json.mock.calls[0]?.[0] as { items: { expectedAmount: number; status: string }[] }).items;
    };

    expect(await readItems()).toEqual([expect.objectContaining({ expectedAmount: 39.9, status: 'paid' })]);
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionStatusKey: owner.statuses.EXPIRED });
    expect(await readItems()).toEqual([expect.objectContaining({ expectedAmount: 20, status: 'overdue' })]);
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { hidden: true, transactionStatusKey: owner.statuses.BOOKED });
    expect(await readItems()).toEqual([expect.objectContaining({ expectedAmount: 39.9, status: 'paid' })]);
  });

  it('uses the linked charge’s current amount and date, and reopens the bill if the charge becomes a transfer or credit', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const date = day('2026-03-10');
    const reported = day('2026-02-02');
    const series = await addSeries(em, { account: owner.account, currencyKey: owner.currency, displayName: 'Internet', nextExpectedAt: date, tenantKey: owner.tenant });
    const payment = await addTransaction(em, owner, { amount: -39.9, date: reported, status: 'PENDING' });
    const transfer = em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
    em.create(RecurringOccurrence, {
      amount: 39.9,
      currencyKey: owner.currency,
      matchStatus: RecurringOccurrenceMatchStatus.matched,
      occurrenceDate: reported,
      recurringSeriesKey: series,
      transactionKey: payment,
    }, { partial: true });
    await em.flush();

    setTenantContext(DI.em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });
    const readItems = async () => {
      const json = vi.fn();
      await getRecurringOccurrences(
        Object.assign(mockReq({ query: { from: '2026-03-01', to: '2026-03-31' } }), { appuser: owner.appuser, tenant: owner.tenant }),
        mockRes({ json }),
      );
      return (json.mock.calls[0]?.[0] as { items: { date: Date; expectedAmount: number; status: string }[] }).items;
    };

    const key = { transactionKey: payment.transactionKey };
    await em.nativeUpdate(Transaction, key, {
      appuserSettlementAmount: -29.95, settlementAmount: -29.95, transactionDate: day('2026-03-12'), transactionStatusKey: owner.statuses.BOOKED,
    });
    expect(await readItems()).toEqual([expect.objectContaining({ date: day('2026-03-12'), expectedAmount: 29.95, status: 'paid' })]);
    await em.nativeUpdate(Transaction, key, { transactionTypeKey: transfer });
    expect(await readItems()).toEqual([expect.objectContaining({ date: day('2026-03-10'), status: 'overdue' })]);

    await em.nativeUpdate(Transaction, key, { appuserSettlementAmount: 29.95, settlementAmount: 29.95, transactionTypeKey: null });
    expect(await readItems()).toEqual([expect.objectContaining({ date: day('2026-03-10'), status: 'overdue' })]);
  });

  it('returns nothing when the household has no confirmed series', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    await addSeries(em, { currencyKey: owner.currency, displayName: 'Candidate', nextExpectedAt: day('2026-03-10'), status: RecurringSeriesStatus.candidate, tenantKey: owner.tenant });

    setTenantContext(DI.em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });
    const json = vi.fn();
    await getRecurringOccurrences(
      Object.assign(mockReq({ query: { from: '2026-03-01', to: '2026-03-31' } }), { appuser: owner.appuser, tenant: owner.tenant }),
      mockRes({ json }),
    );

    expect(json).toHaveBeenCalledWith({ installments: [], items: [] });
  });

  it('rejects an inverted or oversized range', async () => {
    const req = (query: Record<string, string>) => Object.assign(mockReq({ query }), { appuser: undefined, tenant: { tenantKey: 1 } });

    await expect(getRecurringOccurrences(req({ from: '2026-03-31', to: '2026-03-01' }), mockRes())).rejects.toBeInstanceOf(BadRequestError);
    await expect(getRecurringOccurrences(req({ from: '2026-01-01', to: '2026-03-31' }), mockRes())).rejects.toBeInstanceOf(BadRequestError);
    await expect(getRecurringOccurrences(req({ from: '2026-03-01', to: '2026-05-02' }), mockRes())).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('PATCH /v1/recurring/:recurringSeriesId', () => {
  const db = useTestDatabase();

  it('commits valid range edits and keeps both stored bounds when a partial edit would invert them', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const series = await addSeries(em, {
      account: owner.account, currencyKey: owner.currency, displayName: 'Water',
      nextExpectedAt: day('2026-03-10'), tenantKey: owner.tenant,
    });
    const params = { recurringSeriesId: String(series.recurringSeriesKey) };
    const update = (body: { expectedAmountMax?: number; expectedAmountMin?: number }) =>
      updateRecurringSeries(
        Object.assign(mockReq({ body, params }), { tenant: owner.tenant, user: owner.appuser }),
        mockRes(),
      );
    setTenantContext(DI.em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });

    await update({ expectedAmountMax: 50, expectedAmountMin: 30 });
    await expect(update({ expectedAmountMin: 60 })).rejects.toBeInstanceOf(BadRequestError);

    const stored = await db.em().findOneOrFail(RecurringSeries, { recurringSeriesKey: series.recurringSeriesKey });
    expect(stored).toMatchObject({ expectedAmountMax: 50, expectedAmountMin: 30 });
  });
});

describe('PATCH /v1/recurring/:recurringSeriesId cadence', () => {
  const db = useTestDatabase();

  afterEach(() => {
    vi.useRealTimers();
  });

  /** A monthly bill paid on each of `paid`, edited with `body` on `today`; returns its stored next date. */
  async function editedNextDate(input: { body: Record<string, unknown>; paid?: string[]; status?: RecurringSeriesStatus; today?: string }) {
    vi.useFakeTimers({ now: day(input.today ?? '2026-03-20'), toFake: ['Date'] });
    const em = db.em();
    const household = await seedHousehold(em);
    const { account, currency: currencyKey } = household;
    const series = await addSeries(em, { account, currencyKey, displayName: 'Insurance', nextExpectedAt: day('2026-04-05'), status: input.status, tenantKey: household.tenant });
    for (const date of input.paid ?? ['2026-01-05', '2026-02-05', '2026-03-05']) {
      const transactionKey = await addTransaction(em, household, { amount: -20, date: day(date), status: 'BOOKED' });
      em.create(RecurringOccurrence, { amount: 20, currencyKey, matchStatus: RecurringOccurrenceMatchStatus.matched, occurrenceDate: day(date), recurringSeriesKey: series, transactionKey }, { partial: true });
      series.lastSeenAt = day(date);
    }
    await em.flush();

    setTenantContext(DI.em, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });
    const json = vi.fn();
    await updateRecurringSeries(
      Object.assign(mockReq({ body: input.body, params: { recurringSeriesId: String(series.recurringSeriesKey) } }), { appuser: household.appuser, tenant: household.tenant, user: household.appuser }),
      mockRes({ json }),
    );
    const stored = await db.em().findOneOrFail(RecurringSeries, { recurringSeriesKey: series.recurringSeriesKey });
    expect((json.mock.calls[0]?.[0] as { recurringSeries: { nextExpectedAt: Date } }).recurringSeries.nextExpectedAt).toEqual(stored.nextExpectedAt);
    return stored.nextExpectedAt?.toISOString().slice(0, 10);
  }

  it.each([
    ['quarterly', '2026-06-05'],
    ['yearly', '2027-03-05'],
    ['biweekly', '2026-04-02'],
    ['weekly', '2026-03-26'],
  ])('moves the next date of a bill now %s to %s, counted from its last payment', async (cadence, next) => {
    await expect(editedNextDate({ body: { cadence } })).resolves.toBe(next);
  });

  it('keeps a month-end payment day', async () => {
    await expect(editedNextDate({ body: { cadence: 'quarterly' }, paid: ['2025-12-31', '2026-01-31', '2026-02-28'] })).resolves.toBe('2026-05-31');
  });

  it('never leaves the next date in the past', async () => {
    await expect(editedNextDate({ body: { cadence: 'quarterly' }, today: '2026-10-01' })).resolves.toBe('2026-12-05');
  });

  it.each([
    ['the cadence is sent unchanged', { body: { cadence: 'monthly', displayName: 'Cover' }, today: '2026-10-01' }],
    ['the bill is paused', { body: { cadence: 'quarterly' }, status: RecurringSeriesStatus.paused }],
    ['the same edit ends the bill', { body: { cadence: 'quarterly', status: 'ended' } }],
    ['no payment is known', { body: { cadence: 'quarterly' }, paid: [] }],
  ])('keeps the next date when %s', async (_case, input) => {
    await expect(editedNextDate(input)).resolves.toBe('2026-04-05');
  });

  it.each([
    { how: 'an edit of its status', resume: 'edit' },
    { how: 'confirming it', resume: 'confirm' },
  ] as const)('counts the next date from the last payment when a bill edited while paused resumes by $how', async ({ resume }) => {
    const paused = await editedNextDate({ body: { cadence: 'quarterly' }, status: RecurringSeriesStatus.paused });
    expect(paused).toBe('2026-04-05');

    const { recurringSeriesKey } = await db.em().findOneOrFail(RecurringSeries, { displayName: 'Insurance' });
    const context = { appuser: (await db.em().find(Appuser, {}))[0], tenant: (await db.em().find(Tenant, {}))[0] };
    const request = Object.assign(mockReq({ body: resume === 'edit' ? { status: 'confirmed' } : {}, params: { recurringSeriesId: String(recurringSeriesKey) } }), { ...context, user: context.appuser });
    await (resume === 'edit' ? updateRecurringSeries : confirmRecurringSeries)(request, mockRes({ json: vi.fn() }));

    const resumed = await db.em().findOneOrFail(RecurringSeries, { recurringSeriesKey });
    expect(resumed).toMatchObject({ nextExpectedAt: day('2026-06-05'), status: 'confirmed' });
  });
});
