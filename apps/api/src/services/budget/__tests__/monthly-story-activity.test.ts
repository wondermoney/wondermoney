import { describe, expect, it, vi } from 'vitest';

import { addAccount, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { householdsWithActivity } from '../monthly-story-activity';

const JULY = { end: new Date('2026-08-01T00:00:00Z'), start: new Date('2026-07-01T00:00:00Z') };
const MID_JULY = new Date('2026-07-15T12:00:00Z');

/* The monthly story goes only to people whose household did something in the story's month. */
describe('households with activity in the monthly story month', () => {
  const db = useTestDatabase();

  it('counts a household with a transaction dated in the month', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'BOOKED' });

    await expect(householdsWithActivity(db.em(), [household.tenant.tenantKey], JULY)).resolves.toEqual([household.tenant.tenantKey]);
  });

  it('leaves out a household whose accounts had no transaction that month', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addAccount(em, household);
    await addTransaction(em, household, { amount: -12, date: new Date('2026-06-30T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -12, date: new Date('2026-08-01T00:00:00Z'), status: 'BOOKED' });

    await expect(householdsWithActivity(db.em(), [household.tenant.tenantKey], JULY)).resolves.toEqual([]);
  });

  it('neither lends another household its activity nor lets it hide this one', async () => {
    const em = db.em();
    const idle = await seedHousehold(em);
    const busy = await seedHousehold(em);
    await addTransaction(em, busy, { amount: -40, date: MID_JULY, status: 'BOOKED' });

    await expect(householdsWithActivity(db.em(), [idle.tenant.tenantKey], JULY)).resolves.toEqual([]);
    await expect(householdsWithActivity(db.em(), [idle.tenant.tenantKey, busy.tenant.tenantKey], JULY)).resolves.toEqual([busy.tenant.tenantKey]);

    await addTransaction(em, idle, { amount: -5, date: MID_JULY, status: 'BOOKED' });
    await expect(householdsWithActivity(db.em(), [idle.tenant.tenantKey], JULY)).resolves.toEqual([idle.tenant.tenantKey]);
  });

  it('ignores deleted and expired transactions and those on a deleted account', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const deleted = await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'BOOKED' });
    deleted.deletedAt = new Date();
    await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'EXPIRED' });
    const closedDown = await addAccount(em, household);
    await addTransaction(em, household, { account: closedDown, amount: -12, date: MID_JULY, status: 'BOOKED' });
    closedDown.deletedAt = new Date();
    await em.flush();

    await expect(householdsWithActivity(db.em(), [household.tenant.tenantKey], JULY)).resolves.toEqual([]);
  });
});
