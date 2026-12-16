import { describe, expect, it } from 'vitest';

import { ensureTransferAudienceChangeQueue, parseTransferAudienceChangePayload } from '../transfer-audience-change.queue';

/** pg-boss's own check (attorney.assertObjectName): anything else crashes the worker at start-up. */
const PG_BOSS_NAME = /^[\w./-]+$/u;

/*
 * The mocked boss in the other tests accepts any name, so a queue pg-boss refuses would only show
 * when the real worker starts. Every name the transfer.audience-change queue hands pg-boss is
 * checked here; a payload that is not one household is refused.
 */
describe('transfer.audience-change queue', () => {
  it('gives pg-boss only names it accepts', async () => {
    const names: string[] = [];
    await ensureTransferAudienceChangeQueue({
      createQueue: (name: string, options?: Record<string, unknown>) => {
        names.push(name);
        for (const key of ['deadLetter', 'singletonKey', 'key']) if (typeof options?.[key] === 'string') names.push(options[key]);
        return Promise.resolve();
      },
    });

    expect(names.length).toBeGreaterThanOrEqual(1);
    for (const name of names) expect(name).toMatch(PG_BOSS_NAME);
  });

  it('refuses a payload that names no household, or anything besides one', () => {
    for (const payload of [{}, { tenantKey: 0 }, { tenantKey: 5.5 }, { accountKeys: [3], tenantKey: 5 }]) {
      expect(() => parseTransferAudienceChangePayload(payload)).toThrow();
    }
    expect(parseTransferAudienceChangePayload({ tenantKey: 5 })).toEqual({ tenantKey: 5 });
  });
});
