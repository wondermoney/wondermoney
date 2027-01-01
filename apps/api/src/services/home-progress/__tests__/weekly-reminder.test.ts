import { randomUUID } from 'node:crypto';

import type { Job } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handlePushSendJob } from '@app/jobs/push-send.worker';
import { PushDevicePlatform } from '@entity/PushDevice';
import { PushDeviceService } from '@service/push/push-device.service';
import type { Enqueue } from '@service/queue/enqueue';

import { actOnProgress, readProgress } from '../home-progress';
import { readReminder, setReminder, sweepWeekly } from '../weekly-reminder';
import { decideWeek, listWeeks, readWeek } from '../weekly-reviews';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

describe('weekly spending reminders', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  const monday = new Date('2026-01-12T09:00:00Z');
  const first = new Date('2026-01-05T12:00Z');
  async function setup() {
    const em = db.em();
    const h = await seedHousehold(em);
    const actor = { tenant: h.tenant, user: h.appuser };
    const user = h.appuser.appuserKey;
    h.appuser.preferences = { previewFeatures: true };
    const devices = new PushDeviceService(em);
    async function phone() {
      const session = randomUUID();
      const token = 'ExpoPushToken[' + randomUUID() + ']';
      await em
        .getConnection()
        .execute('insert into better_auth."user" ("id","name","email","emailVerified") values (?,?,?,true) on conflict do nothing', [
          h.appuser.externalUserId,
          'Tester',
          h.appuser.emailAddress,
        ]);
      await em
        .getConnection()
        .execute('insert into better_auth."session" ("id","expiresAt","token","createdAt","updatedAt","userId") values (?,?,?,?,?,?)', [
          session,
          new Date('2030-01-01'),
          randomUUID(),
          first,
          first,
          h.appuser.externalUserId,
        ]);
      await devices.register(user, session, { platform: PushDevicePlatform.IOS, token }, first);
      return { session, token };
    }
    const a = await phone(),
      b = await phone();
    const pay = (date: string) => addTransaction(em, h, { amount: -42, date: new Date(date), status: 'BOOKED' });
    await pay('2025-12-27T12:00Z');
    const seen = new Date('2025-12-28T15:00Z');
    await actOnProgress(actor, { action: 'seen', revision: (await readProgress(actor, seen)).revision }, seen);
    await pay('2026-01-03T12:00Z');
    await pay('2026-01-08T12:00Z');
    const jobs: unknown[] = [];
    const receipts: unknown[] = [];
    const enqueue = {
      send: (_: string, payload: unknown) => {
        jobs.push(payload);
        return Promise.resolve('id');
      },
      sendAfter: (_: string, payload: unknown) => {
        receipts.push(payload);
        return Promise.resolve('id');
      },
    } as unknown as Enqueue;
    const send = vi.fn(() => Promise.resolve([{ id: 'ticket', status: 'ok' as const }]));
    const run = (data: unknown, now = monday) =>
      handlePushSendJob({ data, id: 'job' } as Job<unknown>, {
        client: { getReceipts: () => Promise.resolve({}), send },
        em,
        enqueue,
        now: () => now,
      });
    const finish = async (now: Date, action: 'finish' | 'reopen' | 'skip' = 'finish') => {
      const entry = (await listWeeks(actor, now)).current;
      if (!entry) throw new Error('Review missing');
      return decideWeek(actor, entry.ref, { action, revision: entry.revision }, now);
    };
    const enable = () => setReminder(actor, a.session, { action: 'enable', token: a.token }, first);
    const sweep = (date = monday) => sweepWeekly(em, enqueue, date);
    return { a, actor, b, devices, em, enable, finish, jobs, receipts, run, send, sweep, user };
  }
  it('offers once after finishing, checks the session and lets web turn it off independently', async () => {
    const { a, actor, b, enable, finish } = await setup();
    await expect(enable()).rejects.toThrow();
    await finish(first);
    expect(await readReminder(actor, a.session, first)).toMatchObject({ available: true, enabled: false, offer: true });
    await setReminder(actor, a.session, { action: 'dismiss' }, first);
    expect((await readReminder(actor, b.session, first)).offer).toBe(false);
    await expect(setReminder(actor, b.session, { action: 'enable', token: a.token }, first)).rejects.toThrow();
    expect(await enable()).toMatchObject({ enabled: true, thisPhone: true });
    expect(await readReminder(actor, b.session, first)).toMatchObject({ enabled: true, thisPhone: false });
    expect(await setReminder(actor, b.session, { action: 'disable' }, first)).toMatchObject({ enabled: false, offer: false });
  });
  it('targets just the chosen phone once, including after verified token rotation, with a resolvable private link', async () => {
    const { a, actor, devices, enable, finish, jobs, receipts, run, send, sweep, user } = await setup();
    await finish(first);
    await enable();
    await sweep(new Date('2026-01-12T08:59Z'));
    expect(jobs).toHaveLength(0);
    await sweep();
    expect(jobs).toHaveLength(1);
    expect(JSON.stringify(jobs)).not.toContain(a.token);
    const token = 'ExpoPushToken[' + randomUUID() + ']';
    await devices.register(user, a.session, { platform: PushDevicePlatform.IOS, previousToken: a.token, token }, monday);
    await Promise.all([run(jobs[0]), run(jobs[0])]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([
      {
        body: expect.any(String),
        channelId: 'default',
        data: { url: expect.stringMatching(/^\/weekly-review\/[a-f0-9]{64}$/) },
        priority: 'high',
        sound: 'default',
        title: 'WonderMoney',
        to: token,
      },
    ]);
    expect(receipts).toHaveLength(1);
    const entry = (await listWeeks(actor, monday)).current;
    if (!entry) throw new Error('Missing week');
    expect(JSON.stringify(send.mock.calls)).toContain(entry.ref);
    expect((await readWeek(actor, entry.ref, monday)).entry.status).toBe('ready');
  });
  // An older app can't open the review from the notification while reviews are off on Home.
  it.each([
    [undefined, false],
    ['', false],
    ['unknown', false],
    ['1.0.9', false],
    ['1.0.30', false],
    ['1.0.31', true],
    ['1.0.100', true],
    ['1.1', true],
    ['2.0.0', true],
  ])('with reviews hidden on Home, a phone with app %s gets the opted-in reminder: %s', async (appVersion, reminded) => {
    const { a, actor, devices, enable, finish, jobs, run, send, sweep, user } = await setup();
    await finish(first);
    await enable();
    const register = (version?: string) =>
      devices.register(user, a.session, { appVersion: version, platform: PushDevicePlatform.IOS, token: a.token }, first);
    await register(appVersion);
    await actOnProgress(actor, { action: 'disable', revision: (await readProgress(actor, monday)).revision }, monday);
    expect((await readReminder(actor, a.session, monday)).enabled).toBe(true);
    await sweep();
    expect(jobs).toHaveLength(reminded ? 1 : 0);
    // One queued before the phone went back to this version is checked again before it is sent.
    await register('1.0.31');
    await sweep();
    await register(appVersion);
    await run(jobs.at(-1));
    expect(send).toHaveBeenCalledTimes(reminded ? 1 : 0);
  });
  it('sends to an app of any version while reviews show on Home', async () => {
    const { enable, finish, jobs, run, send, sweep } = await setup();
    await finish(first);
    await enable();
    await sweep();
    await run(jobs[0]);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(['finish', 'skip and reopen', 'session change', 'token disabled', 'expired', 'wrong day', 'opt out'])(
    'rechecks after enqueue and suppresses on %s',
    async (reason) => {
      const { a, actor, b, devices, em, enable, finish, jobs, run, send, sweep, user } = await setup();
      await finish(first);
      await enable();
      await sweep();
      expect(jobs).toHaveLength(1);
      if (reason === 'finish') await finish(monday);
      if (reason === 'skip and reopen') {
        await finish(monday, 'skip');
        await finish(monday, 'reopen');
      }
      if (reason === 'opt out') await setReminder(actor, b.session, { action: 'disable' }, monday);
      if (reason === 'session change')
        await devices.register(user, b.session, { platform: PushDevicePlatform.IOS, token: a.token }, monday);
      if (reason === 'token disabled') await devices.disable(await devices.liveDevices(user, monday), monday);
      if (reason === 'expired') await em.getConnection().execute('delete from better_auth."session" where id=?', [a.session]);
      await run(jobs[0], reason === 'wrong day' ? new Date('2026-01-13T00:00Z') : monday);
      expect(send).not.toHaveBeenCalled();
      expect((await readReminder(actor, a.session, monday)).enabled).toBe(['finish', 'skip and reopen', 'wrong day'].includes(reason));
    },
  );
  it('claims the in-app offer exactly once without enrolling or changing email', async () => {
    const { a, actor, b, finish } = await setup();
    await finish(first);
    const original = await readReminder(actor, a.session, first);
    const firstOffer = await setReminder(actor, a.session, { action: 'claim' }, first);
    const duplicate = await setReminder(actor, b.session, { action: 'claim' }, first);
    expect(firstOffer).toMatchObject({ claimed: true, enabled: false, weeklyEmail: original.weeklyEmail });
    expect(duplicate).toMatchObject({ claimed: false, enabled: false, offer: false });
  });
  it('a delayed sweep cannot send after the review window ends', async () => {
    const { enable, finish, jobs, run, send, sweep } = await setup();
    await finish(first);
    await enable();
    await sweep();
    await run(jobs[0], new Date('2026-01-19T10:00Z'));
    expect(send).not.toHaveBeenCalled();
  });
  it('never retries an uncertain handoff to Expo', async () => {
    const { enable, finish, jobs, run, send, sweep } = await setup();
    await finish(first);
    await enable();
    await sweep();
    send.mockRejectedValueOnce(new Error('timeout'));
    await expect(run(jobs[0])).rejects.toThrow('timeout');
    await run(jobs[0]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
