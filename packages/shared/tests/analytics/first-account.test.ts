import { expect, it, vi } from 'vitest';

import { ANALYTICS_EVENTS, analyticsEventProblems, firstAccountExposure, firstAccountOffer } from '../../lib/analytics';

it('counts only the account actions on offer, including when Home changes the set', () => {
  const send = vi.fn();
  const home = firstAccountExposure(send);
  const actions = ['connect', 'manual', 'budget', 'goal'];
  home.show(firstAccountOffer(['budget']));
  const suggested = firstAccountOffer(actions, 'budget', 'manual');
  home.show(suggested);
  home.show(suggested);
  home.select(suggested, 'connect');
  home.select(suggested, 'budget');
  const list = firstAccountOffer(actions);
  home.show(list);
  home.select(list, 'connect');
  expect(send.mock.calls).toEqual([
    ['first_account_choices_viewed', { presentation: 'suggested', choices: ['manual'] }],
    ['first_account_choices_viewed', { presentation: 'list', choices: ['bank', 'manual'] }],
    ['first_account_choice_selected', { presentation: 'list', choice: 'bank' }],
  ]);
});

it('refuses arbitrary values, repeated options and extra properties on both clients', () => {
  for (const surface of ['web', 'mobile'] as const) {
    for (const choices of [['manual', 'manual'], ['bank', 'details'], ['?start=import']]) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, 'first_account_choices_viewed', { presentation: 'list', choices })).not.toEqual([]);
    }
    for (const properties of [{ choice: 'other' }, { choice: 'manual', accountKey: 3 }, { choice: 'bank', path: '/example' }]) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, 'first_account_choice_selected', { presentation: 'list', ...properties })).not.toEqual([]);
    }
  }
});
