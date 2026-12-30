import { describe, expect, it } from 'vitest';

import type { Enqueue } from '@service/queue/enqueue';

import { enqueuePushReceiptCheck, enqueuePushSend, ensurePushSendQueue, parsePushSendPayload, scheduleWeeklyReview } from '../push-send.queue';

/** pg-boss's own check (attorney.assertObjectName): anything else crashes the worker at start-up. */
const PG_BOSS_NAME = /^[\w./-]+$/u;

/*
 * The mocked boss in the other tests accepts any name, so a queue or key pg-boss refuses would
 * only show when the real worker starts. Every name the push queue hands pg-boss is checked here.
 */
describe('push-send queue names', () => {
  it('rejects unknown data on weekly sweeps and deliveries', () => {
    expect(() => parsePushSendPayload({ after: -1, type: 'weekly-sweep' })).toThrow();
    const delivery = { appuserKey: 1, membershipKey: 2, pushDeviceKey: 3, ref: 'a'.repeat(64), type: 'weekly' };
    expect(parsePushSendPayload(delivery)).toEqual(delivery);
    expect(() => parsePushSendPayload({ ...delivery, token: 'private' })).toThrow();
    expect(() => parsePushSendPayload({ ...delivery, ref: '/accounts/1' })).toThrow();
  });

  it('gives pg-boss only names it accepts', async () => {
    const names: string[] = [];
    const record = (name: string, options?: Record<string, unknown>) => {
      names.push(name);
      for (const key of ['deadLetter', 'singletonKey', 'key']) if (typeof options?.[key] === 'string') names.push(options[key]);
    };
    await ensurePushSendQueue({ createQueue: (name: string, options?: Record<string, unknown>) => { record(name, options); return Promise.resolve(); } });
    await scheduleWeeklyReview({
      schedule: (name, cron, data, options) => {
        record(name, { ...options });
        expect(name).toBe('push-send');
        expect(cron).toBe('0 9 * * 1');
        expect(options).toMatchObject({ key: 'weekly-review', singletonKey: 'weekly-review', tz: 'Europe/Lisbon' });
        expect(parsePushSendPayload(data)).toEqual({ type: 'weekly-sweep' });
        return Promise.resolve();
      },
    });
    const enqueue = {
      send: (queue: string, _payload: unknown, options?: Record<string, unknown>) => { record(queue, options); return Promise.resolve('job'); },
      sendAfter: (queue: string, _payload: unknown, options?: Record<string, unknown>) => { record(queue, options); return Promise.resolve('job'); },
    } as unknown as Enqueue;
    await enqueuePushSend({ appuserKey: 1, notification: { kind: 'test' }, type: 'send' }, { enqueue });
    await enqueuePushReceiptCheck([{ id: 'receipt-1', pushDeviceKey: 1 }], new Date(), { enqueue });

    expect(names.length).toBeGreaterThanOrEqual(4);
    for (const name of names) expect(name).toMatch(PG_BOSS_NAME);
  });
});
