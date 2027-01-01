import { RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { TEST_SERVER_URL, untilSomeoneWaits, withoutWaiting } from '@app/__tests__/__helpers__/row-locks';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { DI } from '@app/database/di';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser } from '@entity/Appuser';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';

import { deliverAnalyticsOutboxBatch } from '../analytics-outbox.worker';

const PERSON = '1f8fab82-1cc1-427b-9f51-5b9fe416bd88';

// Two transactions side by side need a server: PGlite has one connection.
describe.runIf(TEST_SERVER_URL)('a person while their events are being sent', () => {
  const db = useTestDatabase({ postgresUrl: TEST_SERVER_URL });
  useRequestContextEm(db);
  let household: Household;
  /** The names of the events of each batch that was sent. */
  let sent: string[][];

  beforeEach(async () => {
    sent = [];
    household = await seedHousehold(db.em());
    const em = db.em();
    await em.nativeUpdate(Appuser, { appuserKey: household.appuser.appuserKey }, { externalUserId: PERSON });
    for (const event of ['first', 'second']) {
      em.create(AnalyticsOutbox, { distinctId: PERSON, eventId: event, eventName: 'signup', properties: { locale: 'EN', method: 'email' } }, { partial: true });
    }
    await em.flush();
  });

  const inRequest = <T>(work: () => Promise<T>) => RequestContext.create(db.orm.em, work);
  const deliver = (whileSending?: () => Promise<void>) => inRequest(() => deliverAnalyticsOutboxBatch({
    em: db.em(),
    env: { ANALYTICS_OUTBOX_MODE: 'live', POSTHOG_API_KEY: 'test-key' },
    posthogClient: {
      captureBatch: async (events) => {
        sent.push(events.map((event) => String(event.properties?.['$insert_id'])));
        await whileSending?.();
      },
    },
  }));

  /** A batch that is being sent, until `finish`. What goes on meanwhile starts outside of its transaction. */
  async function sending() {
    const sendingNow = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<void>();
    const delivering = deliver(() => { sendingNow.resolve(); return answered.promise; });
    // A failed assertion must not leave the transaction open and block the next test's reset.
    onTestFinished(async () => { answered.resolve(); await delivering; });
    await Promise.race([sendingNow.promise, delivering.then(() => { throw new Error('No events reached the transport'); })]);
    return { finish: () => { answered.resolve(); return delivering; } };
  }

  it('can go on adding what belongs to them', async () => {
    const batch = await sending();

    await withoutWaiting(db.em(), (tx) => addTransaction(tx, household, { amount: -12, date: new Date('2026-12-01'), status: 'BOOKED' }));

    expect(await batch.finish()).toMatchObject({ delivered: 2 });
  });

  it('gets each event once, when another batch starts', async () => {
    const batch = await sending();

    expect(await deliver()).toMatchObject({ delivered: 0, scanned: 0 });
    // Nor one that was added since: the batch that has the person's events sends them in order.
    const em = db.em();
    em.create(AnalyticsOutbox, { distinctId: PERSON, eventId: 'third', eventName: 'signup', properties: { locale: 'EN', method: 'email' } }, { partial: true });
    await em.flush();
    expect(await deliver()).toMatchObject({ delivered: 0, scanned: 0 });

    expect(await batch.finish()).toMatchObject({ delivered: 2 });
    expect(await deliver()).toMatchObject({ delivered: 1 });
    expect(await deliver()).toMatchObject({ delivered: 0 });
    expect(sent).toEqual([['first', 'second'], ['third']]);
  });

  it('waits to object until they are sent', async () => {
    const batch = await sending();

    await expect(withoutWaiting(db.em(), (tx) => tx.nativeUpdate(Appuser, { appuserKey: household.appuser.appuserKey }, { analyticsObjectedAt: new Date() }))).rejects.toThrow('lock timeout');

    await batch.finish();
  });

  it('waits to be deleted until they are sent', async () => {
    const batch = await sending();
    const deleted = vi.fn();
    const deleting = inRequest(async () => deleteWonderMoneyAccount(
      await DI.em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }),
      { adminEmail: () => undefined, authAdmin: { deleteUser: () => Promise.resolve() }, confirmationEmail: () => Promise.resolve({ type: 'intercepted' }) },
    )).then(deleted);
    await untilSomeoneWaits(db.em());
    expect(deleted).not.toHaveBeenCalled();

    expect(await batch.finish()).toMatchObject({ delivered: 2 });
    await deleting;

    expect(await db.em().findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false })).toMatchObject({ deletedAt: expect.any(Date) });
    expect(sent).toEqual([['first', 'second']]);
  });
});
