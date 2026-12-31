import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { addAccount, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { WeeklySpendingReview } from '@entity/WeeklySpendingReview';

import { actOnProgress, readProgress } from '../home-progress';
import { availableWeek, decideWeek, listWeeks, readWeek } from '../weekly-reviews';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

/** What the released 1.48.0 mobile app reads (`weekly-review-contract.ts` at that tag). It drops every other field. */
const releasedEntry = z.object({
  from: z.iso.date(),
  ref: z.string().regex(/^[0-9a-f]{64}$/),
  revision: z.string().min(1),
  status: z.enum(['ready', 'skipped', 'finished']),
  to: z.iso.date(),
});
const releasedOverview = z.object({
  before: z.iso.date().optional(),
  completed: z.int().nonnegative(),
  current: releasedEntry.optional(),
  history: z.array(releasedEntry),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  started: z.boolean(),
});

describe('weekly spending reviews', () => {
  const db = useTestDatabase();
  const first = new Date('2026-01-05T00:00:00Z');
  const second = new Date('2026-01-12T10:00:00Z');
  const third = new Date('2026-01-19T10:00:00Z');
  function offer(overview: Awaited<ReturnType<typeof listWeeks>>) {
    if (!overview.current) throw new Error('Expected a review');
    return overview.current;
  }
  async function setup() {
    const em = db.em();
    const h = await seedHousehold(em);
    const actor = { tenant: h.tenant, user: h.appuser };
    const seen = new Date('2025-12-28T15:00:00Z');
    const pay = (amount: number, date: string) => addTransaction(em, h, { amount: -amount, date: new Date(date), status: 'BOOKED' });
    await pay(416, '2025-12-27T12:00Z');
    const progress = await readProgress(actor, seen);
    await actOnProgress(actor, { action: 'seen', revision: progress.revision }, seen);
    return { actor, em, h, pay };
  }
  it('requires a whole Monday through Sunday after setup and respects both Lisbon clock changes', () => {
    expect(availableWeek('2025-12-28T13:00Z', new Date('2026-01-04T23:59:59Z'))).toBeNull();
    expect(availableWeek('2025-12-29T13:00Z', first)).toBeNull();
    expect(availableWeek('2025-12-29T13:00Z', second)?.from).toBe('2026-01-05');
    expect(availableWeek('2026-03-22T13:00Z', new Date('2026-03-29T22:59:59Z'))).toBeNull();
    expect(availableWeek('2026-03-22T13:00Z', new Date('2026-03-29T23:00Z'))?.from).toBe('2026-03-23');
    expect(availableWeek('2026-10-18T14:00Z', new Date('2026-10-25T23:59Z'))).toBeNull();
    expect(availableWeek('2026-10-18T14:00Z', new Date('2026-10-26T00:00Z'))?.from).toBe('2026-10-19');
  });
  it('a late booking creates one offer, reading leaves it ready, and completing counts in January', async () => {
    const { actor, em, h, pay } = await setup();
    await addTransaction(em, h, { amount: -5, date: new Date('2026-01-02T10:00Z'), status: 'PENDING' });
    expect((await listWeeks(actor, first)).current).toBeUndefined();
    await pay(39, '2025-12-29T00:00Z');
    await pay(43, '2026-01-04T23:59:59Z');
    await pay(94, '2026-01-05T00:00Z');
    const entry = offer(await listWeeks(actor, first));
    expect(entry).toMatchObject({ from: '2025-12-29', status: 'ready', to: '2026-01-04' });
    const detail = await readWeek(actor, entry.ref, first);
    expect(detail.summary?.total).toBe(82);
    expect(detail.comparison).toBeUndefined();
    expect((await listWeeks(actor, first)).history).toHaveLength(0);
    const command = { action: 'finish' as const, revision: detail.entry.revision };
    const done = await decideWeek(actor, entry.ref, command, first);
    expect(done).toMatchObject({ completed: 1, current: { status: 'finished' }, month: '2026-01' });
    expect(await decideWeek(actor, entry.ref, command, first)).toEqual(done);
    await expect(decideWeek(actor, entry.ref, { ...command, action: 'skip' }, first)).rejects.toThrow();
    const next = offer(await listWeeks(actor, second));
    expect((await readWeek(actor, next.ref, second)).comparison).toMatchObject({ difference: 12, from: '2025-12-29' });
    await addAccount(em, h, { isPrivate: true });
    expect((await readWeek(actor, next.ref, second)).comparison).toBeUndefined();
  });
  it('skips neutrally, reopens in the same window and rejects stale revisions and old weeks', async () => {
    const { actor, pay } = await setup();
    await pay(82, '2026-01-03T11:00Z');
    const entry = offer(await listWeeks(actor, first));
    const skipped = await decideWeek(actor, entry.ref, { action: 'skip', revision: entry.revision }, first);
    expect(skipped.completed).toBe(0);
    const reopened = await decideWeek(actor, entry.ref, { action: 'reopen', revision: offer(skipped).revision }, first);
    expect(reopened.current?.status).toBe('ready');
    expect(reopened.history).toHaveLength(0);
    await expect(decideWeek(actor, entry.ref, { action: 'finish', revision: entry.revision }, first)).rejects.toThrow();
    const again = await decideWeek(actor, entry.ref, { action: 'skip', revision: offer(reopened).revision }, first);
    await pay(69, '2026-01-08T11:00Z');
    await expect(decideWeek(actor, entry.ref, { action: 'reopen', revision: offer(again).revision }, second)).rejects.toThrow();
    const next = offer(await listWeeks(actor, second));
    expect((await readWeek(actor, next.ref, second)).comparison?.difference).toBe(-13);
    expect((await listWeeks(actor, third)).current).toBeUndefined();
  });
  it('counts by opening Monday until Sunday even if the month changes midweek', async () => {
    const { actor, pay } = await setup();
    await pay(23, '2026-01-22T11:00Z');
    const sunday = new Date('2026-02-01T22:00:00Z');
    const entry = offer(await listWeeks(actor, sunday));
    const done = await decideWeek(actor, entry.ref, { action: 'finish', revision: entry.revision }, sunday);
    expect(done).toMatchObject({ completed: 1, month: '2026-01' });
    const monday = await listWeeks(actor, new Date('2026-02-02T00:00Z'));
    expect(monday).toMatchObject({ completed: 0, month: '2026-02' });
    expect(monday.history).toMatchObject([{ ref: entry.ref, status: 'finished' }]);
  });
  it('keeps current and past reviews in Reports while hidden on Home', async () => {
    const { actor, pay } = await setup();
    await pay(46, '2026-01-03T11:00Z');
    const entry = offer(await listWeeks(actor, first));
    await decideWeek(actor, entry.ref, { action: 'skip', revision: entry.revision }, first);
    const progress = await readProgress(actor, first);
    const off = await actOnProgress(actor, { action: 'disable', revision: progress.revision }, first);
    const paused = await listWeeks(actor, first);
    expect(paused.reportsCurrent).toMatchObject({ ref: entry.ref, status: 'skipped' });
    expect(paused.history).toMatchObject([{ ref: entry.ref, status: 'skipped' }]);
    expect((await readWeek(actor, entry.ref, first)).summary?.total).toBe(46);
    await actOnProgress(actor, { action: 'enable', revision: off.revision }, first);
    const restored = await listWeeks(actor, first);
    expect(restored.reportsCurrent).toBeUndefined();
    expect(offer(restored).status).toBe('skipped');
  });
  it('keeps a ready week off Home in the released 1.48.0 app while the switch is off', async () => {
    const { actor, pay } = await setup();
    await pay(46, '2026-01-03T11:00Z');
    // That app invites on Home when a review has started and has a current week, else it shows the setup card.
    const invites = (overview: unknown) => {
      const { current, started } = releasedOverview.parse(overview);
      return started && !!current;
    };
    expect(invites(await listWeeks(actor, first))).toBe(true);
    await actOnProgress(actor, { action: 'disable', revision: (await readProgress(actor, first)).revision }, first);
    const off = await listWeeks(actor, first);
    expect(off.reportsCurrent?.status).toBe('ready');
    expect(releasedOverview.parse(off)).toEqual({ completed: 0, history: [], month: '2026-01', started: false });
    expect((await readProgress(actor, first)).state).toBe('disabled');
    // Finishing it from Reports in a new client changes nothing on Home either.
    const week = off.reportsCurrent;
    if (!week) throw new Error('Expected a review in Reports');
    const finished = await decideWeek(actor, week.ref, { action: 'finish', revision: week.revision }, first);
    expect(finished).toMatchObject({ completed: 1, reportsCurrent: { status: 'finished' } });
    expect(invites(finished)).toBe(false);
  });
  it('pages older decisions without repeating the cursor or creating empty weeks', async () => {
    const { actor, em, h } = await setup();
    const member = await em.findOneOrFail(AppuserTenant, { appuserKey: h.appuser, tenantKey: h.tenant });
    for (let i = 0; i < 9; i++) {
      const weekStart = new Date(Date.UTC(2025, 11, 29 + i * 7)).toISOString().slice(0, 10);
      em.create(WeeklySpendingReview, { finishedAt: new Date(Date.UTC(2026, 0, 5 + i * 7)), membership: member, ref: String(i).repeat(64), revision: 1, weekStart });
    }
    await em.flush();
    const now = new Date('2026-03-16T00:00Z');
    const latest = await listWeeks(actor, now);
    expect(latest.history).toHaveLength(8);
    expect(latest.before).toBe('2026-01-05');
    const older = await listWeeks(actor, now, latest.before);
    expect(older.history).toMatchObject([{ from: '2025-12-29' }]);
    expect(older.before).toBeUndefined();
    expect(older.completed).toBe(1);
  });
  it('recomputes history after edits and loss of access, preserves counts and rejects foreign references', async () => {
    const { actor, em, h, pay } = await setup();
    const tx = await pay(82, '2026-01-03T12:00Z');
    const entry = offer(await listWeeks(actor, first));
    await pay(1, '2026-01-02T12:00Z');
    await expect(decideWeek(actor, entry.ref, { action: 'finish', revision: entry.revision }, first)).rejects.toThrow();
    const updated = offer(await listWeeks(actor, first));
    await decideWeek(actor, entry.ref, { action: 'finish', revision: updated.revision }, first);
    const partner = await addPartner(em, h, {});
    const viewer = await addPartner(em, h, { role: HouseholdRole.VIEWER });
    await expect(readWeek({ ...actor, user: partner }, entry.ref, first)).rejects.toThrow();
    await expect(listWeeks({ ...actor, user: viewer }, first)).rejects.toThrow();
    em.remove(tx);
    await em.flush();
    expect((await readWeek(actor, entry.ref, second)).summary?.total).toBe(1);
    expect((await listWeeks(actor, second)).completed).toBe(1);
  });
});
