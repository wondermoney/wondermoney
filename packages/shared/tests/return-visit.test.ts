import { expect, it, vi } from 'vitest';

import { recordVisit, ReturnVisit } from '../lib/return-visit';

const now = Date.UTC(2026, 11, 29);
const month = 30 * 86400000;

function session() {
  let stored: string | null = null;
  const store = {
    getItem: () => stored,
    setItem: (_key: string, value: string) => { stored = value; },
  };
  const track = vi.fn();
  const visit = new ReturnVisit(store, 'household', track);
  const unsubscribe = visit.subscribe(() => {});
  recordVisit(store, 'household', now - month);
  return { visit, unsubscribe, track, store };
}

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
  store.setItem('', 'null');
  expect(recordVisit(store, 'new household', now)).toBe(false);
  expect(recordVisit({ ...store, setItem: () => { throw new Error('full'); } }, 'new household', now + month)).toBe(false);
});
