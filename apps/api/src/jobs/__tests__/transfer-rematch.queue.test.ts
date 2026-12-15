import { describe, expect, it } from 'vitest';

import type { Enqueue } from '@service/queue/enqueue';

import { enqueueTransferRematchJob, ensureTransferRematchQueue } from '../transfer-rematch.queue';

/** pg-boss's own check (attorney.assertObjectName): anything else crashes the worker at start-up. */
const PG_BOSS_NAME = /^[\w./-]+$/u;

/*
 * The mocked boss in the other tests accepts any name, so a queue or key pg-boss refuses would
 * only show when the real worker starts. Every name the transfer.rematch queue hands pg-boss is
 * checked here; a payload that names no household or no account never reaches it.
 */
describe('transfer.rematch queue', () => {
  function recording() {
    const names: string[] = [];
    const record = (name: string, options?: Record<string, unknown>) => {
      names.push(name);
      for (const key of ['deadLetter', 'singletonKey', 'key']) if (typeof options?.[key] === 'string') names.push(options[key]);
    };
    const enqueue = {
      send: (queue: string, _payload: unknown, options?: Record<string, unknown>) => { record(queue, options); return Promise.resolve('job'); },
      sendAfter: (queue: string, _payload: unknown, options?: Record<string, unknown>) => { record(queue, options); return Promise.resolve('job'); },
    } as unknown as Enqueue;
    return { enqueue, names, record };
  }

  it('gives pg-boss only names it accepts', async () => {
    const { enqueue, names, record } = recording();
    await ensureTransferRematchQueue({ createQueue: (name: string, options?: Record<string, unknown>) => { record(name, options); return Promise.resolve(); } });
    await enqueueTransferRematchJob({ accountKeys: [12, 3, 12], tenantKey: 5 }, { enqueue });
    await enqueueTransferRematchJob({ memberAppuserKey: 9, tenantKey: 5 }, { enqueue });

    expect(names.length).toBeGreaterThanOrEqual(5);
    for (const name of names) expect(name).toMatch(PG_BOSS_NAME);
  });

  it('refuses a payload that names no household, no account, or both accounts and a member', async () => {
    const { enqueue, names } = recording();
    const refused = [
      { accountKeys: [], tenantKey: 5 },
      { accountKeys: [3], tenantKey: 0 },
      { accountKeys: [3], memberAppuserKey: 9, tenantKey: 5 },
    ] as unknown as Parameters<typeof enqueueTransferRematchJob>[0][];

    for (const payload of refused) await expect(enqueueTransferRematchJob(payload, { enqueue })).rejects.toThrow();
    expect(names).toEqual([]);
  });
});
