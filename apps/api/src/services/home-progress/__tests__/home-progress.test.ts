import { describe, expect, it, vi } from 'vitest';

import { addAccount, addCategory, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { HouseholdRole } from '@entity/AppuserTenant';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';

import { actOnProgress, readProgress } from '../home-progress';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

describe('a spending answer belongs to the viewer in this household', () => {
  const db = useTestDatabase();
  const now = new Date('2026-07-12T11:00:00Z');
  async function setup() {
    const em = db.em();
    const h = await seedHousehold(em);
    const actor = (user = h.appuser) => ({ tenant: h.tenant, user });
    const payment = (amount: number) => addTransaction(em, h, { amount, date: now, status: 'BOOKED' });
    return { actor, em, h, payment };
  }
  it('counts each booked purchase once and reveals only its category portion', async () => {
    const { actor, em, h, payment } = await setup();
    const a = await addCategory(em, h, 'Lunch');
    const b = await addCategory(em, h, 'Groceries');
    const split = await payment(-50);
    await setTransactionSplits(em, { appuserKey: h.appuser.appuserKey, tenantKey: h.tenant.tenantKey }, split.transactionKey, [
      { amount: -20, categoryKey: a.categoryKey },
      { amount: -30, categoryKey: b.categoryKey },
    ]);
    await payment(100);
    await addTransaction(em, h, { amount: -60, date: now, status: 'PENDING' });
    const result = await readProgress(actor(), now, String(b.categoryKey));
    expect(result).toMatchObject({
      state: 'ready',
      summary: { categories: [{ amount: 30 }, { amount: 20 }], count: 1, payments: [{ amount: 30 }], total: 50 },
    });
  });
  it('keeps private payments, progress and stale actions isolated', async () => {
    const { actor, em, h } = await setup();
    const partner = await addPartner(em, h, {});
    const viewer = await addPartner(em, h, { role: HouseholdRole.VIEWER });
    const account = await addAccount(em, h, { isPrivate: true });
    await addTransaction(em, h, { account, amount: -42, date: now, status: 'BOOKED' });
    const ready = await readProgress(actor(), now);
    expect((await readProgress(actor(partner), now)).state).toBe('waiting');
    await expect(readProgress(actor(viewer), now)).rejects.toThrow();
    const seen = await actOnProgress(actor(), { action: 'seen', revision: ready.revision }, now);
    expect(seen.state).toBe('answered');
    const done = await actOnProgress(actor(), { action: 'close', revision: seen.revision }, now);
    expect(done.state).toBe('closed');
    expect((await actOnProgress(actor(), { action: 'close', revision: seen.revision }, now)).revision).toBe(done.revision);
    await expect(actOnProgress(actor(), { action: 'snooze', revision: ready.revision }, now)).rejects.toThrow();
    expect((await readProgress(actor(partner), now)).state).toBe('waiting');
  });
  it('withholds success without spending and pauses for fourteen days', async () => {
    const { actor, payment } = await setup();
    const empty = await readProgress(actor(), now);
    await expect(actOnProgress(actor(), { action: 'seen', revision: empty.revision }, now)).rejects.toThrow();
    await payment(-7);
    const ready = await readProgress(actor(), now);
    const later = await actOnProgress(actor(), { action: 'snooze', revision: ready.revision }, now);
    expect(later.state).toBe('paused');
    expect((await readProgress(actor(), new Date('2026-07-26T11:00Z'))).state).toBe('ready');
  });
  it.each([
    ['disable', 'disabled'],
    // Nothing is left to resume once the report has been seen.
    ['snooze', 'answered'],
  ] as const)('after %s on Home a first report in Reports leaves Home %s', async (action, state) => {
    const { actor, payment } = await setup();
    await payment(-17);
    const ready = await readProgress(actor(), now);
    await actOnProgress(actor(), { action, revision: ready.revision }, now);
    if (!ready.summary) throw new Error('Missing spending report');
    const month = ready.summary.from.slice(0, 7);
    const report = await readProgress(actor(), now, undefined, month);
    expect(report.state).toBe('ready');
    const home = await actOnProgress(actor(), { action: 'seen', month, revision: report.revision }, now);
    expect(home.state).toBe(state);
    expect((await readProgress(actor(), now)).state).toBe(state);
    expect((await readProgress(actor(), now, undefined, month)).state).toBe('answered');
  });
  it('allows an older month opened from Reports and pins the same month after rollover', async () => {
    const { actor, em, h } = await setup();
    await addTransaction(em, h, { amount: -98, date: new Date('2024-02-13T14:00:00Z'), status: 'BOOKED' });
    expect((await readProgress(actor(), now)).state).toBe('waiting');
    const history = await readProgress(actor(), now, undefined, '2024-02');
    expect(history).toMatchObject({ state: 'ready', summary: { from: '2024-02-01', to: '2024-02-29', total: 98 } });
    await expect(actOnProgress(actor(), { action: 'seen', month: '2024-03', revision: history.revision }, now)).rejects.toThrow();
    const seen = await actOnProgress(actor(), { action: 'seen', month: '2024-02', revision: history.revision }, now);
    expect(seen.state).toBe('answered');
    const later = await readProgress(actor(), new Date('2026-08-03T11:00:00Z'));
    expect(later).toEqual(seen);
  });

  it('rejects a stale answer and preserves a revealed one across the settings switch', async () => {
    const { actor, payment } = await setup();
    await payment(-17);
    const stale = await readProgress(actor(), now);
    await payment(-9);
    await expect(actOnProgress(actor(), { action: 'seen', revision: stale.revision }, now)).rejects.toThrow();
    const ready = await readProgress(actor(), now);
    const seen = await actOnProgress(actor(), { action: 'seen', revision: ready.revision }, now);
    const off = await actOnProgress(actor(), { action: 'disable', revision: seen.revision }, now);
    expect(off.state).toBe('disabled');
    expect(off.summary).toBeUndefined();
    const on = await actOnProgress(actor(), { action: 'enable', revision: off.revision }, now);
    expect(on.state).toBe('answered');
    expect(on.summary).toEqual(seen.summary);
  });
});
