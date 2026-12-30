import { describe, expect, it } from 'vitest';

import {
  ANALYTICS_EVENTS,
  ANALYTICS_IMPORT_FORMATS,
  ANALYTICS_ONBOARDING_GOALS,
  ANALYTICS_QUESTIONS,
  ANALYTICS_SURFACES,
  ANALYTICS_TIERS,
  type AnalyticsCatalogue,
  featureScreens,
  LEGACY_MOBILE_EVENT_NAMES,
  LEGACY_WEB_EVENT_NAMES,
  mobileFeatureScreens,
  webFeatureScreens,
} from '../../lib/analytics';
import { IMPORT_FORMATS } from '../../lib/import/types';
import { ONBOARDING_GOAL_IDS } from '../../lib/onboarding-goals';

const catalogue: AnalyticsCatalogue = ANALYTICS_EVENTS;
const entries = Object.entries(catalogue);

/** Kept from mobile's ADR allowlist, which predates the questions; #626 decides their future. */
const PRE_CATALOGUE_WITHOUT_QUESTION = new Set(['feedback_submitted']);

/**
 * Names kept although they don't read `thing_happened`: `signup` and `login` predate the
 * catalogue and hold the history the landing funnel counts, and `user_active` was named by
 * epic #628.
 */
const NAMED_BEFORE_THE_RULE = new Set(['signup', 'login', 'user_active']);

/**
 * The only properties that may take a `code` (a value from a list kept outside this package): the
 * website's page ids, and Enable Banking's error codes.
 */
const CODE_PROPERTIES = new Set(['landing_source', 'provider_code']);

const SNAKE_CASE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;
/** Values are codes too, but keep the spelling of the systems they come from (`EN`, `generic-csv`). */
const VALUE = /^[A-Za-z0-9]+(?:[_.-][A-Za-z0-9]+)*$/u;
const IRREGULAR_PAST_TENSE = new Set([
  'begun',
  'done',
  'lost',
  'made',
  'paid',
  'run',
  'seen',
  'sent',
  'set',
  'shown',
  'won',
]);
const INTERFACE_WORDS = new Set([
  'button',
  'clicked',
  'modal',
  'page',
  'row',
  'tab',
  'table',
]);
/** Property names that would hold an identifier, a person or money. */
const FORBIDDEN_PROPERTY_NAME =
  /(?:^|_)(?:id|ids|key|keys|uuid|email|name|names|amount|amounts|balance|balances|value|price|total|text|message|path|url)(?:_|$)/u;

describe('the analytics event catalogue', () => {
  it.each(entries)(
    '%s is named thing_happened, not after the interface',
    (name) => {
      expect(name).toMatch(SNAKE_CASE);
      if (NAMED_BEFORE_THE_RULE.has(name)) return;
      const words = name.split('_');
      const last = words[words.length - 1]!;
      expect(last.endsWith('ed') || IRREGULAR_PAST_TENSE.has(last)).toBe(true);
      expect(words.filter((word) => INTERFACE_WORDS.has(word))).toEqual([]);
    },
  );

  it.each(entries)('%s answers one of the questions', (name, spec) => {
    if (spec.question === null) {
      expect(PRE_CATALOGUE_WITHOUT_QUESTION.has(name)).toBe(true);
    } else {
      expect(ANALYTICS_QUESTIONS).toContain(spec.question);
    }
  });

  it.each(entries)('%s has a tier that follows its surfaces', (_name, spec) => {
    expect(ANALYTICS_TIERS).toContain(spec.tier);
    for (const surface of spec.surfaces)
      expect(ANALYTICS_SURFACES).toContain(surface);
    expect(new Set(spec.surfaces).size).toBe(spec.surfaces.length);
    const fromServer = spec.surfaces.includes('server');
    if (fromServer) expect(spec.surfaces).toEqual(['server']);
    expect(spec.tier).toBe(fromServer ? 'service' : 'behavioural');
  });

  it.each(entries)(
    '%s carries no identifier, person, money or free text',
    (_name, spec) => {
      expect(spec.description.trim()).not.toBe('');
      for (const [property, propertySpec] of Object.entries(spec.properties)) {
        expect(property).toMatch(SNAKE_CASE);
        expect(property).not.toMatch(FORBIDDEN_PROPERTY_NAME);
        expect(propertySpec.description.trim()).not.toBe('');
        if (propertySpec.type === 'code') {
          expect(CODE_PROPERTIES.has(property)).toBe(true);
          expect(propertySpec.pattern.flags).not.toContain('g');
        }
        if (propertySpec.type === 'enum_list') {
          expect(Number.isSafeInteger(propertySpec.maxItems)).toBe(true);
          expect(propertySpec.maxItems).toBeGreaterThan(0);
          expect(propertySpec.maxItems).toBeLessThanOrEqual(
            propertySpec.values.length,
          );
        }
        if (propertySpec.type !== 'enum' && propertySpec.type !== 'enum_list')
          continue;
        expect(new Set(propertySpec.values).size).toBe(
          propertySpec.values.length,
        );
        for (const value of propertySpec.values) expect(value).toMatch(VALUE);
      }
    },
  );

  it.each(entries)(
    '%s sets on the person only its own properties, under a name that holds no identifier, person or money',
    (_name, spec) => {
      for (const [personProperty, property] of Object.entries(
        spec.personProperties ?? {},
      )) {
        expect(personProperty).toMatch(SNAKE_CASE);
        expect(personProperty).not.toMatch(FORBIDDEN_PROPERTY_NAME);
        expect(Object.keys(spec.properties)).toContain(property);
      }
    },
  );

  it("sends from mobile its ADR's events, less the facts the server records, the import, bank and key setup steps, the onboarding goals, push, nudges, email links and the rating prompt (#626, #737, #1640, #2089, #2184)", () => {
    const mobile = entries.filter(([, spec]) =>
      spec.surfaces.includes('mobile'),
    );
    expect(
      Object.fromEntries(
        mobile.map(([name, spec]) => [name, Object.keys(spec.properties)]),
      ),
    ).toEqual({
      bank_connection_abandoned: ['provider'],
      bank_connection_started: ['provider'],
      bank_key_setup_started: ['entry'],
      bank_key_setup_step_viewed: ['step'],
      budget_suggestions_completed: [],
      email_link_opened: ['campaign'],
      example_data_opened: ['source'],
      feature_screen_viewed: ['screen'],
      feedback_submitted: ['category'],
      first_account_choice_selected: ['presentation', 'choice'],
      first_account_choices_viewed: ['presentation', 'choices'],
      import_cancelled: ['kind', 'format'],
      import_failed: ['kind', 'format', 'step', 'phase', 'reason'],
      import_mapped: ['kind', 'format'],
      import_reviewed: ['kind', 'format'],
      import_started: ['kind', 'format'],
      in_app_nudge_interacted: ['nudge', 'action', 'feature', 'choice'],
      onboarding_completed: [],
      onboarding_goals_selected: ['goals'],
      onboarding_step_skipped: ['step'],
      onboarding_step_viewed: ['step'],
      push_category_toggled: ['category', 'enabled'],
      push_notification_opened: ['category'],
      push_offer_shown: ['category'],
      rating_prompt_requested: [],
      signup_started: ['from_demo'],
    });
  });

  it("sends from web only the steps the server can't see, the onboarding goals, nudges, and visits from an email (#625, #1640, #1899, #2184)", () => {
    const web = entries.filter(([, spec]) => spec.surfaces.includes('web'));
    expect(web.map(([name]) => name).sort()).toEqual([
      'bank_connection_started',
      'bank_key_setup_floating_guide_opened',
      'bank_key_setup_link_opened',
      'bank_key_setup_started',
      'bank_key_setup_step_viewed',
      'budget_suggestions_completed',
      'email_link_opened',
      'example_data_opened',
      'feature_screen_viewed',
      'feedback_submitted',
      'first_account_choice_selected',
      'first_account_choices_viewed',
      'import_cancelled',
      'import_failed',
      'import_mapped',
      'import_reviewed',
      'import_started',
      'in_app_nudge_interacted',
      'onboarding_completed',
      'onboarding_goals_selected',
      'onboarding_started',
      'onboarding_step_skipped',
      'onboarding_step_viewed',
      'signup_failed',
      'signup_started',
      'signup_submitted',
    ]);
  });

  it('keeps one identifier for a screen both apps have', () => {
    expect(new Set(featureScreens).size).toBe(featureScreens.length);
    expect([...featureScreens].sort()).toEqual(
      [...new Set([...mobileFeatureScreens, ...webFeatureScreens])].sort(),
    );
  });

  it('lists every onboarding goal, in the order onboarding offers them', () => {
    expect(ANALYTICS_ONBOARDING_GOALS).toEqual(ONBOARDING_GOAL_IDS);
  });

  it('lists every transaction import format, and the broker export', () => {
    expect(ANALYTICS_IMPORT_FORMATS).toEqual([...IMPORT_FORMATS, 'broker_csv']);
  });
});

describe('the legacy names', () => {
  const tables = [
    ['web', LEGACY_WEB_EVENT_NAMES],
    ['mobile', LEGACY_MOBILE_EVENT_NAMES],
  ] as const;

  it.each(tables.flatMap(([surface, names]) => Object.entries(names).map(([before, { now }]) => [surface, before, now] as const)))(
    '%s %s is replaced by a catalogue event, or is still sent by that client, or by the server alone',
    (surface, before, now) => {
      if (now) expect(ANALYTICS_EVENTS).toHaveProperty(now);
      if (!(before in ANALYTICS_EVENTS)) return;
      const surfaces: readonly string[] = ANALYTICS_EVENTS[before as keyof typeof ANALYTICS_EVENTS].surfaces;
      if (now === before && surfaces.includes(surface)) return;
      expect(surfaces).toEqual(['server']);
    },
  );
});
