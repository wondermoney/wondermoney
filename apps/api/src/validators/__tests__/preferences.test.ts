import { describe, expect, it } from 'vitest';

import {
  dashboardLayoutSchema,
  onboardingGoalsSchema,
  patchUserPreferencesSchema,
  userPreferencesSchema,
} from '../preferences';

describe('userPreferencesSchema', () => {
  it('defaults preview features off and the layout to the default order for an empty document', () => {
    expect(userPreferencesSchema.parse({})).toEqual({
      aiHidden: false,
      dashboardLayout: [],
      onboardingGoals: [],
      previewFeatures: false,
    });
  });

  it('keeps a stored boolean', () => {
    expect(userPreferencesSchema.parse({ previewFeatures: true })).toEqual({
      aiHidden: false,
      dashboardLayout: [],
      onboardingGoals: [],
      previewFeatures: true,
    });
  });

  it('keeps the AI-hidden choice and defaults it off', () => {
    expect(userPreferencesSchema.parse({ aiHidden: true })).toMatchObject({ aiHidden: true });
    expect(userPreferencesSchema.parse({}).aiHidden).toBe(false);
    expect(userPreferencesSchema.safeParse({ aiHidden: 'yes' }).success).toBe(false);
  });

  it('keeps a stored layout in order', () => {
    const dashboardLayout = [
      { hidden: false, id: 'net-worth' },
      { hidden: true, id: 'loans' },
    ];

    expect(userPreferencesSchema.parse({ dashboardLayout }).dashboardLayout).toEqual(
      dashboardLayout,
    );
  });

  it('drops keys this release does not know', () => {
    expect(userPreferencesSchema.parse({ futureToggle: 'on', previewFeatures: true })).toEqual({
      aiHidden: false,
      dashboardLayout: [],
      onboardingGoals: [],
      previewFeatures: true,
    });
  });

  it('rejects a wrong type rather than coercing it', () => {
    expect(userPreferencesSchema.safeParse({ previewFeatures: 'yes' }).success).toBe(false);
    expect(userPreferencesSchema.safeParse({ previewFeatures: 1 }).success).toBe(false);
    expect(userPreferencesSchema.safeParse({ previewFeatures: null }).success).toBe(false);
  });
});

describe('dashboardLayoutSchema', () => {
  it('accepts an ordered list of section ids and hidden flags', () => {
    const layout = [
      { hidden: false, id: 'net-worth' },
      { hidden: true, id: 'cashflow' },
    ];

    expect(dashboardLayoutSchema.parse(layout)).toEqual(layout);
  });

  it('keeps ids this release does not render, so a newer client layout survives', () => {
    expect(dashboardLayoutSchema.parse([{ hidden: true, id: 'insights' }])).toEqual([
      { hidden: true, id: 'insights' },
    ]);
  });

  it('deduplicates ids, keeping the first entry', () => {
    expect(
      dashboardLayoutSchema.parse([
        { hidden: true, id: 'loans' },
        { hidden: false, id: 'cashflow' },
        { hidden: false, id: 'loans' },
      ]),
    ).toEqual([
      { hidden: true, id: 'loans' },
      { hidden: false, id: 'cashflow' },
    ]);
  });

  it('trims ids and rejects blank ones', () => {
    expect(dashboardLayoutSchema.parse([{ hidden: false, id: ' loans ' }])).toEqual([
      { hidden: false, id: 'loans' },
    ]);
    expect(dashboardLayoutSchema.safeParse([{ hidden: false, id: '   ' }]).success).toBe(false);
  });

  it('rejects a malformed entry rather than guessing', () => {
    expect(dashboardLayoutSchema.safeParse([{ id: 'loans' }]).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse([{ hidden: 'yes', id: 'loans' }]).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse([{ hidden: false }]).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse('loans').success).toBe(false);
  });

  it('bounds the document', () => {
    const tooMany = Array.from({ length: 65 }, (_, index) => ({
      hidden: false,
      id: `section-${index}`,
    }));

    expect(dashboardLayoutSchema.safeParse(tooMany).success).toBe(false);
  });
});

describe('onboardingGoalsSchema', () => {
  it('keeps up to two goals in the order they were chosen', () => {
    expect(onboardingGoalsSchema.parse(['credit_card', 'budget'])).toEqual(['credit_card', 'budget']);
    expect(onboardingGoalsSchema.parse([])).toEqual([]);
  });

  it('keeps a goal this release does not know, so a newer client survives', () => {
    expect(onboardingGoalsSchema.parse(['a_goal_from_later'])).toEqual(['a_goal_from_later']);
  });

  it('rejects more than two goals', () => {
    expect(onboardingGoalsSchema.safeParse(['budget', 'spending', 'exploring']).success).toBe(false);
  });

  it('rejects anything but a list of non-blank strings', () => {
    expect(onboardingGoalsSchema.safeParse([1]).success).toBe(false);
    expect(onboardingGoalsSchema.safeParse([{ id: 'budget' }]).success).toBe(false);
    expect(onboardingGoalsSchema.safeParse([null]).success).toBe(false);
    expect(onboardingGoalsSchema.safeParse(['  ']).success).toBe(false);
    expect(onboardingGoalsSchema.safeParse('budget').success).toBe(false);
    expect(onboardingGoalsSchema.safeParse(['x'.repeat(65)]).success).toBe(false);
  });

  it('stores a goal chosen twice once', () => {
    expect(onboardingGoalsSchema.parse(['budget', ' budget '])).toEqual(['budget']);
  });

  it('takes only lower-case ids of letters, digits and underscores', () => {
    expect(onboardingGoalsSchema.safeParse(['Credit_Card']).success).toBe(false);
    expect(onboardingGoalsSchema.safeParse(['credit-card']).success).toBe(false);
    expect(onboardingGoalsSchema.safeParse(['budget <b>']).success).toBe(false);
    expect(onboardingGoalsSchema.parse(['goal_2'])).toEqual(['goal_2']);
  });

  it('keeps stored goals when the document is read back', () => {
    expect(userPreferencesSchema.parse({ onboardingGoals: ['credit_card'] }).onboardingGoals).toEqual([
      'credit_card',
    ]);
  });

  it('reads a damaged stored list as its first two valid goals instead of failing the document', () => {
    expect(
      userPreferencesSchema.parse({
        onboardingGoals: ['Bad Id', 3, 'budget', 'budget', 'credit_card', 'spending'],
        previewFeatures: true,
      }),
    ).toEqual({
      aiHidden: false,
      dashboardLayout: [],
      onboardingGoals: ['budget', 'credit_card'],
      previewFeatures: true,
    });
    expect(userPreferencesSchema.parse({ onboardingGoals: 'budget' }).onboardingGoals).toEqual([]);
    expect(userPreferencesSchema.parse({ onboardingGoals: null }).onboardingGoals).toEqual([]);
  });
});

describe('patchUserPreferencesSchema', () => {
  const parseBody = (body: Record<string, unknown>) => patchUserPreferencesSchema.safeParse({ body });

  it.each([true, false])('accepts previewFeatures: %s', (previewFeatures) => {
    const result = parseBody({ previewFeatures });

    expect(result.success).toBe(true);
    expect(result.data?.body).toEqual({ previewFeatures });
  });

  it.each([true, false])('accepts aiHidden: %s', (aiHidden) => {
    const result = parseBody({ aiHidden });

    expect(result.success).toBe(true);
    expect(result.data?.body).toEqual({ aiHidden });
  });

  it('accepts a layout patch and deduplicates it', () => {
    const result = parseBody({
      dashboardLayout: [
        { hidden: false, id: 'net-worth' },
        { hidden: true, id: 'loans' },
        { hidden: false, id: 'loans' },
      ],
    });

    expect(result.success).toBe(true);
    expect(result.data?.body).toEqual({
      dashboardLayout: [
        { hidden: false, id: 'net-worth' },
        { hidden: true, id: 'loans' },
      ],
    });
  });

  it('accepts an empty layout, which restores the default order', () => {
    const result = parseBody({ dashboardLayout: [] });

    expect(result.success).toBe(true);
    expect(result.data?.body).toEqual({ dashboardLayout: [] });
  });

  it('accepts an onboarding goals patch', () => {
    const result = parseBody({ onboardingGoals: ['credit_card', 'budget'] });

    expect(result.success).toBe(true);
    expect(result.data?.body).toEqual({ onboardingGoals: ['credit_card', 'budget'] });
  });

  it('rejects more than two onboarding goals, or goals that are not strings', () => {
    expect(parseBody({ onboardingGoals: ['budget', 'spending', 'exploring'] }).success).toBe(false);
    expect(parseBody({ onboardingGoals: [7] }).success).toBe(false);
    expect(parseBody({ onboardingGoals: 'budget' }).success).toBe(false);
    expect(parseBody({ onboardingGoals: ['Budget'] }).success).toBe(false);
  });

  it('drops unknown keys from a patch instead of storing them', () => {
    const result = parseBody({ futureToggle: 'on', previewFeatures: true });

    expect(result.success).toBe(true);
    expect(result.data?.body).toEqual({ previewFeatures: true });
  });

  it('rejects a patch with no known preference', () => {
    expect(parseBody({}).success).toBe(false);
    expect(parseBody({ futureToggle: true }).success).toBe(false);
  });

  it('rejects a wrong type', () => {
    expect(parseBody({ previewFeatures: 'yes' }).success).toBe(false);
    expect(parseBody({ previewFeatures: 1 }).success).toBe(false);
    expect(parseBody({ dashboardLayout: [{ hidden: 1, id: 'loans' }] }).success).toBe(false);
  });
});
