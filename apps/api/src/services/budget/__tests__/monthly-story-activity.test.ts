import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { TransactionType } from '@entity/TransactionType';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { householdsWithStoryActivity } from '../monthly-story-activity';

/** July in Lisbon, as the story's month is. */
const JULY = { end: new Date('2026-07-31T23:00:00Z'), start: new Date('2026-06-30T23:00:00Z') };
const MID_JULY = new Date('2026-07-15T12:00:00Z');

async function transferType(em: EntityManager) {
  const type = (await em.findOne(TransactionType, { name: 'TRANSFER_OUT' })) ?? em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
  await em.flush();
  return type;
}

/* The monthly story goes only to people whose household had something to tell them in the story's month. */
describe('households with monthly story activity', () => {
  const db = useTestDatabase();

  it('counts a household where the person had a transaction on their own account that month', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'BOOKED' });

    await expect(householdsWithStoryActivity(db.em(), household.appuser.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([household.tenant.tenantKey]);
  });

  it('leaves out a household whose accounts had no transaction that month', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addAccount(em, household);
    await addTransaction(em, household, { amount: -12, date: new Date('2026-06-30T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -12, date: new Date('2026-08-01T00:00:00Z'), status: 'BOOKED' });

    await expect(householdsWithStoryActivity(db.em(), household.appuser.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([]);
  });

  it('does not send a story when the only activity is hidden', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: -12, date: MID_JULY, hidden: true, status: 'BOOKED' });

    await expect(householdsWithStoryActivity(db.em(), household.appuser.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([]);
  });

  it('counts another member\'s spending the person sees, never on a private account not shared with them', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const ownerOnly = await addAccount(em, household, { isPrivate: true, name: 'Owner only' });
    await addTransaction(em, household, { account: ownerOnly, amount: -12, date: MID_JULY, status: 'BOOKED' });

    await expect(householdsWithStoryActivity(db.em(), partner.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([]);

    // The owner's spending on the shared account is the partner's story too.
    await addTransaction(em, household, { amount: -3, date: MID_JULY, status: 'BOOKED' });
    await expect(householdsWithStoryActivity(db.em(), partner.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([household.tenant.tenantKey]);
  });

  it('neither lends another household its activity nor lets it hide this one', async () => {
    const em = db.em();
    const idle = await seedHousehold(em);
    const busy = await seedHousehold(em);
    await addTransaction(em, busy, { amount: -40, date: MID_JULY, status: 'BOOKED' });

    await expect(householdsWithStoryActivity(db.em(), idle.appuser.appuserKey, [idle.tenant.tenantKey], JULY)).resolves.toEqual([]);
    // Even asked about both, another household's rows count only for its own members.
    await expect(householdsWithStoryActivity(db.em(), idle.appuser.appuserKey, [idle.tenant.tenantKey, busy.tenant.tenantKey], JULY)).resolves.toEqual([]);
    await expect(householdsWithStoryActivity(db.em(), busy.appuser.appuserKey, [idle.tenant.tenantKey, busy.tenant.tenantKey], JULY)).resolves.toEqual([busy.tenant.tenantKey]);

    await addTransaction(em, idle, { amount: -5, date: MID_JULY, status: 'BOOKED' });
    await expect(householdsWithStoryActivity(db.em(), idle.appuser.appuserKey, [idle.tenant.tenantKey], JULY)).resolves.toEqual([idle.tenant.tenantKey]);
  });

  it('ignores what the story leaves out: deleted, expired and transfer transactions, and deleted accounts', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const deleted = await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'BOOKED' });
    deleted.deletedAt = new Date();
    await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'EXPIRED' });
    await addTransaction(em, household, { amount: -12, date: MID_JULY, status: 'BOOKED', type: await transferType(em) });
    const removed = await addAccount(em, household);
    await addTransaction(em, household, { account: removed, amount: -12, date: MID_JULY, status: 'BOOKED' });
    removed.deletedAt = new Date();
    await em.flush();

    await expect(householdsWithStoryActivity(db.em(), household.appuser.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([]);
  });

  it('counts the month\'s spending on an account closed since', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    await addTransaction(em, household, { account: card, amount: -12, date: MID_JULY, status: 'BOOKED' });
    card.closed = true;
    await em.flush();

    await expect(householdsWithStoryActivity(db.em(), household.appuser.appuserKey, [household.tenant.tenantKey], JULY)).resolves.toEqual([household.tenant.tenantKey]);
  });
});
