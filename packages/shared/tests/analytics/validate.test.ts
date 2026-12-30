import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  ANALYTICS_EVENTS,
  type AnalyticsCaptureArgs,
  type AnalyticsCatalogue,
  analyticsEventProblems,
  analyticsPersonProperties,
  type CatalogueCaptureArgs,
  createCatalogueCapture,
} from '../../lib/analytics';

/** A catalogue of the property kinds, independent of which real events exist. */
const FIXTURE = {
  report_viewed: {
    description: 'A report was shown.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      report: {
        type: 'enum',
        values: ['cashflow', 'net_worth'],
        description: 'Which report.',
      },
      filtered: {
        type: 'boolean',
        description: 'Whether a filter was set.',
        optional: true,
      },
    },
  },
  import_abandoned: {
    description: 'An import was left before committing.',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'imports',
    properties: { rows: { type: 'count', description: 'Rows in the file.' } },
  },
  signup_completed: {
    description: 'A signup finished.',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      landing_source: {
        type: 'code',
        pattern: /^[a-z][A-Za-z0-9]{1,63}$/u,
        description: 'A page id.',
        optional: true,
      },
    },
  },
  onboarding_started: {
    description: 'Onboarding began.',
    surfaces: ['mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {},
  },
  budget_created: {
    description: 'A budget was created.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {},
  },
  interests_chosen: {
    description: 'The person chose what interests them.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      interests: {
        type: 'enum_list',
        values: ['saving', 'investing', 'budgeting'],
        maxItems: 2,
        description: 'What they chose.',
      },
    },
    personProperties: { chosen_interests: 'interests' },
  },
} as const satisfies AnalyticsCatalogue;

describe('analyticsEventProblems', () => {
  it('allows only resumable steps on a bank key link request or open', () => {
    for (const [surface, event] of [['server', 'bank_key_setup_link_requested'], ['web', 'bank_key_setup_link_opened']] as const) {
      for (const step of ['sign_in', 'create_application', 'activate', 'application_id']) {
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { step })).toEqual([]);
      }
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { step: 'done' })).not.toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { step: 'activate', url: 'https://example.test' })).not.toEqual([]);
    }
  });

  it('rejects feedback content and individual ratings', () => {
    for (const surface of ['web', 'mobile'] as const) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, 'feedback_submitted', { category: 'bug', message: 'Example' })).not.toEqual([]);
    }
    expect(analyticsEventProblems(ANALYTICS_EVENTS, 'mobile', 'rating_prompt_requested', { rating: 5 })).not.toEqual([]);
  });

  it('allows the inactive application notice on clients and only bounded link choices', () => {
    const event = 'in_app_nudge_interacted';
    const shown = { nudge: 'bank_app_inactive_notice', action: 'shown' };
    for (const surface of ['web', 'mobile'] as const) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, shown)).toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { ...shown, applicationId: 'private' })).not.toEqual([]);
    }
    expect(analyticsEventProblems(ANALYTICS_EVENTS, 'server', event, shown)).not.toEqual([]);
    const clicked = { ...shown, action: 'clicked' };
    for (const choice of ['guide', 'settings']) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, 'web', event, { ...clicked, choice })).toEqual([]);
    }
    expect(analyticsEventProblems(ANALYTICS_EVENTS, 'web', event, { ...clicked, choice: '/settings?tab=bank-provider' })).not.toEqual([]);
  });

  it('accepts setup help choices on clients and rejects credentials, provider text and identifiers', () => {
    const event = 'in_app_nudge_interacted';
    const shown = { nudge: 'bank_setup_help', action: 'shown' };
    expect(analyticsEventProblems(ANALYTICS_EVENTS, 'server', event, shown)).not.toEqual([]);
    for (const surface of ['web', 'mobile'] as const) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, shown)).toEqual([]);
      for (const choice of ['retry', 'existing_key', 'add', 'import']) {
        const click = { ...shown, action: 'clicked', choice };
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, click)).toEqual([]);
        for (const extra of [{ choice: 'provider error' }, { token: 'example' }, { accountId: 1 }, { amount: 1 }]) {
          expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { ...click, ...extra })).not.toEqual([]);
        }
      }
    }
  });

  it('limits page tours to four screen labels without routes, context or content', () => {
    const event = 'in_app_nudge_interacted';
    const tour = { nudge: 'page_tour', action: 'shown' };
    for (const feature of ['accounts', 'transactions', 'budget_month', 'budget_year']) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, 'web', event, { ...tour, feature })).toEqual([]);
    }
    for (const extra of [
      { feature: '/accounts/42' }, { feature: 'oauth_consent' }, { feature: 'custom label' },
      { reviewScope: 'local' }, { amount: 1 }, { title: 'example' }, { step: 1 },
    ]) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, 'web', event, { ...tour, ...extra })).not.toEqual([]);
    }
  });

  it('accepts budget review choices without accepting budget tour labels or paths as choices', () => {
    const event = 'in_app_nudge_interacted';
    const click = { nudge: 'budget_overrun', action: 'clicked' };
    for (const surface of ['web', 'mobile'] as const) {
      for (const choice of ['plan', 'transactions']) {
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { ...click, choice })).toEqual([]);
      }
      for (const choice of ['budget_month', 'budget_year', '/accounts/transactions']) {
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { ...click, choice })).not.toEqual([]);
      }
    }
  });

  it.each(['recurring_review', 'recurring_change', 'forecast_shortfall', 'weekly_review', 'monthly_review'])('allows %s without any payment details', nudge => {
    for (const surface of ['web', 'mobile'] as const) {
      for (const action of ['shown', 'clicked', 'dismissed', 'completed']) {
        const properties = { nudge, action };
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, 'in_app_nudge_interacted', properties)).toEqual([]);
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, 'in_app_nudge_interacted', { ...properties, merchant: 'Example' })).not.toEqual([]);
      }
    }
  });

  it('counts welcome actions without adding an optional send or accepting recipient details', () => {
    for (const campaign of ['welcome_setup', 'welcome_home']) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, 'web', 'email_link_opened', { campaign })).toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, 'web', 'email_link_opened', { campaign, owner: 'Example' })).not.toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, 'server', 'comms_email_sent', { campaign, category: 'growth', locale: 'EN' })).not.toEqual([]);
    }
  });

  it('refuses free-form campaign, push, nudge and demo attribution data', () => {
    for (const [surface, event, properties] of [
      ['server', 'comms_email_sent', { campaign: 'weekly_insights', category: 'weekly_insights', locale: 'DE' }],
      ['server', 'comms_push_sent', { category: 'bankSyncAlerts', locale: 'PT', amount: 10 }],
      ['mobile', 'email_link_opened', { campaign: 'https://example.test' }],
      ['mobile', 'push_category_toggled', { category: 'budgetAlerts', enabled: 'yes' }],
      ['mobile', 'push_notification_opened', { category: 'personal category' }],
      ['web', 'in_app_nudge_interacted', { nudge: 'home_insights', action: 'free text' }],
      ['web', 'in_app_nudge_interacted', { nudge: 'personal name', action: 'shown' }],
      ['mobile', 'in_app_nudge_interacted', { nudge: 'empty_account_actions', action: 'clicked', choice: 'free text' }],
      ['web', 'bank_key_setup_link_opened', { step: 'free text' }],
      ['mobile', 'signup_started', { from_demo: '1' }],
    ] as const) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, properties)).not.toEqual([]);
    }
  });

  it('accepts budget suggestion completion without any budget data', () => {
    for (const surface of ['web', 'mobile'] as const) {
      const event = 'budget_suggestions_completed';
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event)).toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { amount: 100 })).not.toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { categoryKey: 123 })).not.toEqual([]);
    }
  });

  it('keeps household joins and review completions distinct without local visit details', () => {
    const event = 'in_app_nudge_interacted';
    const actions = ANALYTICS_EVENTS[event].properties.action.values;
    expect(actions.filter(action => action === 'completed')).toHaveLength(1);
    for (const surface of ['web', 'mobile'] as const) {
      for (const [nudge, action] of [
        ['household_join', 'clicked'],
        ['first_spending', 'completed'],
        ['recurring_review', 'completed'],
        ['budget_overrun', 'completed'],
        ['goal_contribution', 'completed'],
        ['return_review', 'completed'],
      ]) {
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { nudge, action })).toEqual([]);
        expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { nudge, action, reviewScope: 'local' })).not.toEqual([]);
      }
    }
  });

  it('accepts an event with exactly its properties', () => {
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'report_viewed', {
        report: 'cashflow',
      }),
    ).toEqual([]);
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'report_viewed', {
        report: 'cashflow',
        filtered: true,
      }),
    ).toEqual([]);
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'import_abandoned', { rows: 0 }),
    ).toEqual([]);
    expect(
      analyticsEventProblems(FIXTURE, 'mobile', 'onboarding_started'),
    ).toEqual([]);
  });

  it('refuses an unknown event, or one from the wrong surface', () => {
    expect(analyticsEventProblems(FIXTURE, 'web', 'account_delete')).toEqual([
      'account_delete is not in the event catalogue',
    ]);
    expect(analyticsEventProblems(FIXTURE, 'web', 'toString')).toEqual([
      'toString is not in the event catalogue',
    ]);
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'onboarding_started'),
    ).toEqual(['onboarding_started is not sent from web']);
    expect(analyticsEventProblems(FIXTURE, 'web', 'budget_created')).toEqual([
      'budget_created is not sent from web',
    ]);
  });

  it('refuses an unknown, missing or out-of-list property', () => {
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'report_viewed', {
        report: 'cashflow',
        accountKey: '12',
      }),
    ).toEqual(['report_viewed has no property accountKey']);
    expect(analyticsEventProblems(FIXTURE, 'web', 'report_viewed', {})).toEqual(
      ['report_viewed is missing report'],
    );
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'report_viewed', {
        report: 'spending',
      }),
    ).toEqual(['report_viewed.report is not a valid enum']);
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'report_viewed', {
        report: 'cashflow',
        filtered: 'yes',
      }),
    ).toEqual(['report_viewed.filtered is not a valid boolean']);
  });

  it('takes a code only when it matches its pattern and is short', () => {
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'signup_completed', {
        landing_source: 'toolMortgage',
      }),
    ).toEqual([]);
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'signup_completed', {}),
    ).toEqual([]);
    for (const landing_source of [
      'person@example.com',
      'tool mortgage',
      `t${'a'.repeat(70)}`,
      12,
    ]) {
      expect(
        analyticsEventProblems(FIXTURE, 'web', 'signup_completed', {
          landing_source,
        }),
      ).toEqual(['signup_completed.landing_source is not a valid code']);
    }
  });

  it('takes a list only of distinct values from its list, and no more than its maximum', () => {
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'interests_chosen', {
        interests: ['investing', 'saving'],
      }),
    ).toEqual([]);
    expect(
      analyticsEventProblems(FIXTURE, 'web', 'interests_chosen', {
        interests: [],
      }),
    ).toEqual([]);
    for (const interests of [
      ['saving', 'investing', 'budgeting'],
      ['saving', 'saving'],
      ['gambling'],
      [1],
      'saving',
      [['saving']],
    ]) {
      expect(
        analyticsEventProblems(FIXTURE, 'web', 'interests_chosen', {
          interests,
        }),
      ).toEqual(['interests_chosen.interests is not a valid enum_list']);
    }
  });

  it('takes a count only as a whole number from zero, never an amount', () => {
    for (const rows of [-1, 12.5, Number.NaN, Number.POSITIVE_INFINITY, '3']) {
      expect(
        analyticsEventProblems(FIXTURE, 'web', 'import_abandoned', { rows }),
      ).toEqual(['import_abandoned.rows is not a valid count']);
    }
  });
});

describe('analyticsPersonProperties', () => {
  it('copies the properties an event declares onto the person, under their person names', () => {
    expect(
      analyticsPersonProperties(FIXTURE, 'interests_chosen', {
        interests: ['saving'],
        app: 'wondermoney',
      }),
    ).toEqual({ chosen_interests: ['saving'] });
  });

  it('sets nothing for an event that declares no person property, or one not in the catalogue', () => {
    expect(
      analyticsPersonProperties(FIXTURE, 'report_viewed', { report: 'cashflow' }),
    ).toBeNull();
    expect(
      analyticsPersonProperties(FIXTURE, 'toString', { interests: ['saving'] }),
    ).toBeNull();
    expect(analyticsPersonProperties(FIXTURE, '$pageview', {})).toBeNull();
  });

  it('sets nothing from a value the catalogue refuses', () => {
    for (const interests of [['gambling'], 'saving', undefined, ['person@example.com']]) {
      expect(
        analyticsPersonProperties(FIXTURE, 'interests_chosen', { interests }),
      ).toBeNull();
    }
  });
});

describe('createCatalogueCapture', () => {
  it('sends a matching event to the sink', () => {
    const sink = vi.fn();
    const capture = createCatalogueCapture(FIXTURE, 'web', sink);
    capture('report_viewed', { report: 'net_worth' });
    capture('import_abandoned', { rows: 3 });
    expect(sink.mock.calls).toEqual([
      ['report_viewed', { report: 'net_worth' }],
      ['import_abandoned', { rows: 3 }],
    ]);
  });

  it('drops an event that only a cast let through, and reports the problem without the values', () => {
    const sink = vi.fn();
    const onRejected = vi.fn();
    const capture = createCatalogueCapture(FIXTURE, 'web', sink, onRejected);
    const untyped = capture as unknown as (
      event: string,
      properties?: Record<string, unknown>,
    ) => void;
    untyped('report_viewed', {
      report: 'cashflow',
      email: 'person@example.com',
    });
    expect(sink).not.toHaveBeenCalled();
    expect(onRejected).toHaveBeenCalledWith('report_viewed', [
      'report_viewed has no property email',
    ]);
  });

  it('types each surface by its own events', () => {
    const web = createCatalogueCapture(FIXTURE, 'web', () => undefined);
    const mobile = createCatalogueCapture(FIXTURE, 'mobile', () => undefined);

    web('report_viewed', { report: 'cashflow', filtered: false });
    web('signup_completed');
    web('signup_completed', { landing_source: 'toolMortgage' });
    mobile('onboarding_started');

    // @ts-expect-error an event that is not in the catalogue
    web('account_delete');
    // @ts-expect-error an event of another surface
    web('onboarding_started');
    // @ts-expect-error a service event is never sent from a client
    web('budget_created');
    // @ts-expect-error a property the event does not have
    web('report_viewed', { report: 'cashflow', accountKey: '12' });
    // @ts-expect-error a value outside the list
    web('report_viewed', { report: 'spending' });
    // @ts-expect-error a required property left out
    web('report_viewed', {});
    // @ts-expect-error a count is a number
    web('import_abandoned', { rows: '3' });
    // @ts-expect-error an event without properties takes none
    mobile('onboarding_started', { step: 'welcome' });
    web('interests_chosen', { interests: ['saving', 'investing'] });
    // @ts-expect-error a list holds values from its list only
    web('interests_chosen', { interests: ['gambling'] });
    // @ts-expect-error a list is a list
    web('interests_chosen', { interests: 'saving' });

    expectTypeOf<
      CatalogueCaptureArgs<typeof FIXTURE, 'server'>
    >().toEqualTypeOf<[event: 'budget_created']>();
  });

  it('types the real catalogue per surface', () => {
    expectTypeOf<AnalyticsCaptureArgs<'mobile'>[0]>().toEqualTypeOf<
      | 'bank_connection_abandoned'
      | 'bank_connection_started'
      | 'bank_key_setup_started'
      | 'bank_key_setup_step_viewed'
      | 'budget_suggestions_completed'
      | 'email_link_opened'
      | 'example_data_opened'
      | 'feature_screen_viewed'
      | 'feedback_submitted'
      | 'first_account_choice_selected'
      | 'first_account_choices_viewed'
      | 'import_cancelled'
      | 'import_failed'
      | 'import_mapped'
      | 'import_reviewed'
      | 'import_started'
      | 'in_app_nudge_interacted'
      | 'onboarding_completed'
      | 'onboarding_goals_selected'
      | 'onboarding_step_skipped'
      | 'onboarding_step_viewed'
      | 'push_category_toggled'
      | 'push_notification_opened'
      | 'push_offer_shown'
      | 'rating_prompt_requested'
      | 'signup_started'
    >();
  });
});
