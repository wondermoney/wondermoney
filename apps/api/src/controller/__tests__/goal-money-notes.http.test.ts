import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => ({ calls: [] as unknown[][] }));
const captured = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@utils/logger', () => {
  const record = (...args: unknown[]) => { logged.calls.push(args); };
  return { default: { debug: record, error: record, info: record, warn: record } };
});
vi.mock('@sentry/node', async (original) => ({ ...(await original<object>()), captureException: (...args: unknown[]) => { captured.calls.push(args); } }));
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { GoalActivity } from '@entity/GoalActivity';
import goalRoutes from '@route/goal';

/*
 * A note on money assigned to a goal or moved out of it is for the household: everyone in it reads
 * it in the goal's activity, and nobody else anywhere, the server's own log and error reports included.
 */
describe('a note on money assigned to a goal or moved out', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/goals', goalRoutes);

  beforeEach(() => {
    logged.calls.length = 0;
    captured.calls.length = 0;
  });

  const setUp = async () => {
    const household = await seedHousehold(db.em());
    household.account.appuserCurrencyBalance = 1000;
    await db.em().flush();
    const owner = http.as(household.appuser);
    const { goalKey } = ((await owner.post('/v1/goals').send({ name: 'Trip', targetAmount: 500 }).expect(201)).body as { goal: { goalKey: number } }).goal;
    const notes = async (member: Appuser = household.appuser) => ((await http.as(member).get(`/v1/goals/${goalKey}/activity`).expect(200)).body as { activities: { note: null | string; type: string }[] })
      .activities.filter(({ type }) => type !== 'goal_created').map(({ note, type }) => [type, note]);
    return { goalKey, household, notes, owner };
  };

  it('is trimmed and read by the whole household, whoever wrote it', async () => {
    const { goalKey, household, notes, owner } = await setUp();
    const partner = await addPartner(db.em(), household);
    const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });

    await owner.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100, note: '  Holiday pay  ' }).expect(200);
    await http.as(partner).post(`/v1/goals/${goalKey}/move-out`).send({ amount: 40, note: 'Deposit for the flat' }).expect(200);

    const expected = [['moved_out', 'Deposit for the flat'], ['assigned', 'Holiday pay']];
    for (const member of [household.appuser, partner, viewer]) expect(await notes(member)).toEqual(expected);
  });

  it.each(['assign', 'move-out'])('takes none, an empty one or null as no note on %s', async (action) => {
    const { goalKey, notes, owner } = await setUp();
    await owner.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    for (const body of [{}, { note: '' }, { note: '   ' }, { note: '\u200B \u2060\u202A' }, { note: null }]) await owner.post(`/v1/goals/${goalKey}/${action}`).send({ amount: 1, ...body }).expect(200);

    expect((await notes()).map(([, note]) => note)).toEqual([null, null, null, null, null, null]);
    expect(await db.em().count(GoalActivity, { note: '' })).toBe(0);
  });

  it.each(['assign', 'move-out'])('takes one line of at most 200 characters on %s', async (action) => {
    const { goalKey, notes, owner } = await setUp();
    await owner.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    for (const note of ['x'.repeat(201), 7]) await owner.post(`/v1/goals/${goalKey}/${action}`).send({ amount: 1, note }).expect(400);
    expect(await notes()).toEqual([['assigned', null]]);

    const longest = `${'é'.repeat(199)}!`;
    await owner.post(`/v1/goals/${goalKey}/${action}`).send({ amount: 1, note: ` ${longest} ` }).expect(200);
    expect((await notes())[0]![1]).toBe(longest);
    // A cell copied from a spreadsheet, or a few lines of an email.
    await owner.post(`/v1/goals/${goalKey}/${action}`).send({ amount: 1, note: 'Flights\t\r\nand\u2028hotel\u0000\n' }).expect(200);
    expect((await notes())[0]![1]).toBe('Flights and hotel');
    // A phone number copied on an iPhone comes between marks that set the direction of text.
    await owner.post(`/v1/goals/${goalKey}/${action}`).send({ amount: 1, note: 'Call \u202A+351 912 345 678\u202C\u2069' }).expect(200);
    expect((await notes())[0]![1]).toBe('Call +351 912 345 678');
    // Joined emoji keep what joins them.
    await owner.post(`/v1/goals/${goalKey}/${action}`).send({ amount: 1, note: '👨\u200D👩\u200D👧' }).expect(200);
    expect((await notes())[0]![1]).toBe('👨\u200D👩\u200D👧');
  });

  it('is out of reach of another household', async () => {
    const { goalKey, notes, owner } = await setUp();
    await owner.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100, note: 'SECRET' }).expect(200);
    const stranger = http.as((await seedHousehold(db.em())).appuser);

    const answers = [
      await stranger.get(`/v1/goals/${goalKey}/activity`).expect(404),
      await stranger.get(`/v1/goals/${goalKey}`).expect(404),
      await stranger.post(`/v1/goals/${goalKey}/assign`).send({ amount: 1, note: 'mine' }).expect(404),
      await stranger.post(`/v1/goals/${goalKey}/move-out`).send({ amount: 1, note: 'mine' }).expect(404),
      await stranger.get('/v1/goals').expect(200),
    ];
    expect(JSON.stringify(answers.map(({ body }) => body as unknown))).not.toContain('SECRET');
    expect(await notes()).toEqual([['assigned', 'SECRET']]);
  });

  it('is in no log line or error report, when it is saved, refused or the database fails', async () => {
    const { goalKey, owner } = await setUp();
    const post = (body: object) => owner.post(`/v1/goals/${goalKey}/assign`).send({ note: 'SECRET', ...body });
    await post({ amount: 1 }).expect(200);
    await post({ amount: 1_000_000 }).expect(400);
    await post({ amount: 1, note: `SECRET${'x'.repeat(200)}` }).expect(400);
    await post({ amount: 1, currency: 'USD' }).expect(400);

    const connection = db.em().getConnection();
    await connection.execute('alter table "goal_activity" add constraint "refuses_thirteen" check ("amount" <> 13)');
    try {
      await post({ amount: 13 }).expect(500);
    } finally {
      await connection.execute('alter table "goal_activity" drop constraint "refuses_thirteen"');
    }

    expect(logged.calls.length).toBeGreaterThanOrEqual(4);
    expect(captured.calls).toHaveLength(1);
    const text = (value: unknown): string => JSON.stringify(value, (_key, entry: unknown) => (entry instanceof Error ? pino.stdSerializers.err(entry) : entry));
    expect(text(logged.calls)).not.toContain('SECRET');
    expect(text(captured.calls)).not.toContain('SECRET');
  });
});
