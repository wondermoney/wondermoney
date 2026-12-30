import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recordVisit, ReturnVisit, VISIT_KEY } from '../lib/return-visit';

const now = Date.UTC(2026, 11, 29);
const month = 30 * 86400000;

function session() {
  let stored: string | null = null;
  const store = {
    getItem: (key: string) => key === VISIT_KEY ? stored : null,
    setItem: (key: string, value: string) => { if (key === VISIT_KEY) stored = value; },
  };
  const track = vi.fn();
  const visit = new ReturnVisit(store, 'household', track);
  const unsubscribe = visit.subscribe(() => {});
  recordVisit(store, 'household', now - month);
  return { visit, unsubscribe, track, store };
}

it('only displaces the ordinary action between showing and dismissing the return', () => {
  const { visit } = session();
  visit.open('home', now);
  expect(visit.promotedSnapshot()).toBe(false);
  visit.show();
  expect(visit.promotedSnapshot()).toBe(true);
  visit.stop('dismissed');
  expect(visit.promotedSnapshot()).toBe(false);
});

it('counts one completed review only after following the offer into the inbox', () => {
  const { visit, track } = session();
  visit.open('home', now);
  visit.show();
  visit.show();
  visit.stop('clicked');
  visit.complete();
  expect(track.mock.calls.flat()).toEqual(['shown', 'clicked']);
  visit.open('review', now);
  visit.complete();
  visit.complete();
  expect(track.mock.calls.flat()).toEqual(['shown', 'clicked', 'completed']);
});

it.each(['sign-out', 'background', 'different screen'])('drops attribution on %s', reason => {
  const { visit, unsubscribe, track } = session();
  visit.open('home', now);
  visit.stop('clicked');
  visit.open('review', now);
  if (reason === 'sign-out') unsubscribe();
  if (reason === 'background') visit.close();
  if (reason === 'different screen') visit.open('other', now);
  visit.complete();
  expect(track).not.toHaveBeenCalledWith('completed');
});

it('a direct visit elsewhere consumes the return even if Home opens later', () => {
  const { visit } = session();
  visit.open('other', now);
  visit.open('home', now);
  expect(visit.snapshot()).toBeNull();
  visit.close();
  visit.open('home', now + month - 1);
  expect(visit.snapshot()).toBeNull();
  visit.close();
  visit.open('home', now + 2 * month);
  expect(visit.snapshot()).toBeTruthy();
});

it('unknown, future, corrupt and unwritable visits never qualify', () => {
  const { store } = session();
  expect(recordVisit(store, 'new household', now)).toBe(false);
  expect(recordVisit(store, 'new household', now - month)).toBe(false);
  store.setItem(VISIT_KEY, 'null');
  expect(recordVisit(store, 'new household', now)).toBe(false);
  expect(recordVisit({ ...store, setItem: () => { throw new Error('full'); } }, 'new household', now + month)).toBe(false);
});

describe('weekly review', () => {
  const sunday = new Date(2027, 0, 3, 23, 59).getTime();
  const monday = new Date(2027, 0, 4).getTime();
  const track = vi.fn();
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  function arrive(scope = 'local/person-household', at = sunday) {
    recordVisit(store, scope, at - 1000);
    const visit = new ReturnVisit(store, scope, track);
    visit.open('home', at);
    visit.claimWeekly(at);
    return visit;
  }
  beforeEach(() => {
    track.mockClear();
    values.clear();
  });

  it('uses local Monday even across a year change, without repeating after a clock rollback', () => {
    const visit = arrive(undefined, new Date(2026, 11, 28).getTime());
    expect(visit.weeklySnapshot()).toBe('shown');
    visit.stop('dismissed');
    expect(visit.weeklySnapshot()).toBeNull();
    expect(arrive().weeklySnapshot()).toBeNull();
    expect(arrive(undefined, monday).weeklySnapshot()).toBe('shown');
    expect(arrive().weeklySnapshot()).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it('keeps only the week per server and opaque membership through sign-out and other logins', () => {
    for (const scope of ['local/person-household', 'other/person-household', 'local/person-other', 'local/other-household']) {
      const visit = arrive(scope);
      expect(visit.weeklySnapshot()).toBe('shown');
      visit.stop('clicked');
      visit.open('review', sunday);
      visit.complete();
      values.delete(VISIT_KEY);
    }
    expect([...values.values()]).toEqual(Array(4).fill('2026-12-28'));
    expect(arrive().weeklySnapshot()).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it.each(['saved', 'dismissed', 'sign-out', 'ordinary', 'background', 'away', 'role', 'delayed route', 'expired', 'other window'])(
    'weekly attribution stays on the linked visit and consumes only its first success (%s)', reason => {
      const weekly = vi.fn();
      const scope = 'local/person-household';
      recordVisit(store, scope, sunday - 1);
      const visit = new ReturnVisit(store, scope, track, weekly);
      const unsubscribe = visit.subscribe(() => {});
      vi.useFakeTimers();
      try {
        vi.setSystemTime(sunday);
        visit.open('home');
        visit.claimWeekly();
        expect(weekly).not.toHaveBeenCalled();
        visit.showWeekly();
        visit.showWeekly();
        const action = reason === 'dismissed' ? 'dismissed' : 'clicked';
        visit.stop(action, 'member', reason !== 'other window');
        expect(visit.beginWeeklySave()).toBeUndefined();
        if (reason === 'ordinary') visit.cancelWeekly();
        if (reason === 'delayed route') vi.advanceTimersByTime(30_000);
        visit.open('review');
        const saved = visit.beginWeeklySave();
        const duplicate = visit.beginWeeklySave();
        if (reason === 'sign-out') unsubscribe();
        if (reason === 'background') visit.close();
        if (reason === 'away') { visit.open('other'); visit.open('review'); }
        if (reason === 'role') { visit.checkWeeklyRole('admin'); visit.checkWeeklyRole('member'); }
        if (reason === 'expired') vi.advanceTimersByTime(15 * 60_000);
        expect(weekly.mock.calls.flat()).toEqual(['shown', action]);
        saved?.();
        duplicate?.();
        visit.complete();
        expect(weekly.mock.calls.flat()).toEqual(reason === 'saved' ? ['shown', action, 'completed'] : ['shown', action]);
        expect(track).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('reserves nothing on a directed arrival and gives the 30-day return the entire week', () => {
    const visit = new ReturnVisit(store, 'local/person-household', track);
    visit.open('other', sunday);
    visit.open('home', sunday);
    expect(visit.weeklySnapshot()).toBeNull();
    visit.close();
    recordVisit(store, 'local/person-household', sunday - month);
    visit.open('home', sunday);
    expect(visit.snapshot()).toBe(sunday);
    expect(visit.weeklySnapshot()).toBeNull();
    visit.stop('dismissed');
    expect(arrive().weeklySnapshot()).toBeNull();
  });

  it('only one pending tab can show the check-in, and leaving Home cancels a late claim', () => {
    const tabs = ['first', 'second', 'left'].map(() => new ReturnVisit(store, 'scope', track));
    recordVisit(store, 'scope', sunday - 1);
    for (const tab of tabs) tab.open('home', sunday);
    tabs[2]!.close();
    for (const tab of tabs.reverse()) tab.claimWeekly(sunday);
    expect(tabs.map(tab => tab.weeklySnapshot())).toEqual([null, 'shown', null]);
  });

  it.each(['read fails', 'write fails', 'silent write', 'corrupt'])('skips unreliable history when %s', reason => {
    recordVisit(store, 'scope', sunday - 1);
    const visit = new ReturnVisit({
      getItem(key) {
        if (key !== VISIT_KEY && reason === 'read fails') throw new Error();
        if (key !== VISIT_KEY && reason === 'corrupt') return '0';
        return store.getItem(key);
      },
      setItem(key, value) {
        if (key !== VISIT_KEY && reason === 'write fails') throw new Error();
        if (key === VISIT_KEY || reason !== 'silent write') store.setItem(key, value);
      },
    }, 'scope', track);
    visit.open('home', sunday);
    visit.claimWeekly(sunday);
    expect(visit.weeklySnapshot()).toBeNull();
  });
});
