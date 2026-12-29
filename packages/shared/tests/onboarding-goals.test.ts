import { describe, expect, it } from 'vitest';

import {
  MAX_ONBOARDING_GOALS,
  normalizeOnboardingGoals,
  ONBOARDING_GOAL_IDS,
  onboardingGoalsToUpload,
  planSteps,
  setupChecklist,
  toggleOnboardingGoal,
} from '../lib/onboarding-goals';

describe('the onboarding goals', () => {
  it('offers the credit card goal right after the budget one', () => {
    expect(ONBOARDING_GOAL_IDS.indexOf('credit_card')).toBe(ONBOARDING_GOAL_IDS.indexOf('budget') + 1);
  });
});

describe('normalizeOnboardingGoals', () => {
  it('keeps known goals in their stored order', () => {
    expect(normalizeOnboardingGoals(['credit_card', 'budget'])).toEqual(['credit_card', 'budget']);
  });

  it('drops goals this release does not know, and anything that is not a goal id', () => {
    expect(normalizeOnboardingGoals(['a_goal_from_later', 'spending', 3, null, { id: 'budget' }])).toEqual([
      'spending',
    ]);
    expect(normalizeOnboardingGoals('budget')).toEqual([]);
    expect(normalizeOnboardingGoals(undefined)).toEqual([]);
  });

  it('keeps each goal once and at most the maximum', () => {
    expect(normalizeOnboardingGoals(['budget', 'budget', 'spending', 'exploring'])).toEqual([
      'budget',
      'spending',
    ]);
    expect(normalizeOnboardingGoals([...ONBOARDING_GOAL_IDS])).toHaveLength(MAX_ONBOARDING_GOALS);
  });
});

describe('toggleOnboardingGoal', () => {
  it('adds a goal at the end and removes one that was chosen', () => {
    expect(toggleOnboardingGoal(['budget'], 'credit_card')).toEqual(['budget', 'credit_card']);
    expect(toggleOnboardingGoal(['budget', 'credit_card'], 'budget')).toEqual(['credit_card']);
  });

  it('adds nothing past the maximum', () => {
    expect(toggleOnboardingGoal(['budget', 'credit_card'], 'spending')).toEqual(['budget', 'credit_card']);
  });
});

describe('onboardingGoalsToUpload', () => {
  it('uploads the stored goals while the server holds none', () => {
    expect(onboardingGoalsToUpload([], ['credit_card'])).toEqual(['credit_card']);
    expect(onboardingGoalsToUpload(undefined, ['budget', 'spending'])).toEqual(['budget', 'spending']);
  });

  it('never replaces goals the server already holds, even ones this release does not know', () => {
    expect(onboardingGoalsToUpload(['spending'], ['credit_card'])).toBeNull();
    expect(onboardingGoalsToUpload(['a_goal_from_later'], ['credit_card'])).toBeNull();
  });

  it('uploads nothing when nothing known is stored', () => {
    expect(onboardingGoalsToUpload([], [])).toBeNull();
    expect(onboardingGoalsToUpload([], ['a_goal_from_later'])).toBeNull();
    expect(onboardingGoalsToUpload([], null)).toBeNull();
  });

  it('uploads at most the maximum, each goal once', () => {
    expect(onboardingGoalsToUpload([], ['budget', 'budget', 'spending', 'exploring'])).toEqual([
      'budget',
      'spending',
    ]);
  });
});

describe('first plan', () => {
  it('groups spending choices, defaults to a budget and keeps distinct priorities in order', () => {
    for (const goals of [[], ['future'], ['exploring'], ['all_in_one'], ['budget', 'spending']]) {
      expect(planSteps(goals)).toEqual(['budget']);
    }
    expect(planSteps(['investments_net_worth', 'financial_freedom'])).toEqual(['portfolio', 'goal']);
  });

  it('waits for data, then promotes the next unfinished choice once its status is known', () => {
    const goals = ['credit_card', 'financial_freedom'];
    expect(setupChecklist(goals, { transactions: false }, true).steps).toEqual(['transactions', 'budget', 'portfolio']);
    const done = { transactions: true, account: true, card: true };
    expect(setupChecklist(goals, done).next).toBeUndefined();
    expect(setupChecklist(goals, { ...done, goal: false })).toEqual({
      choices: ['card', 'goal'], next: 'goal', steps: ['goal', 'budget', 'portfolio', 'card', 'account', 'transactions'],
    });
    expect(setupChecklist(goals, { ...done, goal: true }).next).toBeUndefined();
  });
});
