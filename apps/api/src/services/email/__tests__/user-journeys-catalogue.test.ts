import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { EMAIL_CAMPAIGNS } from '@wondermoney/react-email';
import { describe, expect, it } from 'vitest';

import { EmailCategory } from '@service/email/email-preferences';
import { PUSH_CATEGORIES } from '@service/push/push-preference.service';

const REPOSITORY = fileURLToPath(new URL('../../../../../../', import.meta.url));
const CATALOGUE = 'docs/user-journeys.md';
const TEMPLATES = 'packages/react-email/src/templates';

/** The fields every entry of the catalogue fills. */
const FIELDS = ['Purpose', 'Audience and conditions', 'Timing and frequency', 'Never when', 'Consent', 'Action', 'Languages', 'How we know it works', 'Code'];

interface Entry {
  /** What each field of its table says, by the field's name. */
  fields: Map<string, string>;
  title: string;
}

/** The entries of the catalogue: each `####` heading under "## The catalogue", with its table. */
function readEntries(): Entry[] {
  const section = readFileSync(`${REPOSITORY}${CATALOGUE}`, 'utf8').split(/^## /m).find((part) => part.startsWith('The catalogue\n'));
  if (!section) throw new Error(`${CATALOGUE} has no "## The catalogue" section.`);
  return section.split(/^#### /m).slice(1).map((block) => {
    // The last entry of a group is followed by the next group's heading and table.
    const [title = '', ...lines] = (block.split(/^### /m)[0] ?? '').split('\n');
    const rows = lines.map((line) => /^\| ([^|]+) \|(.*)\|$/.exec(line)).filter((row) => row !== null);
    return { fields: new Map(rows.map((row) => [(row[1] ?? '').trim(), (row[2] ?? '').trim()])), title };
  });
}

/** The names an entry's field gives after a marker: `Template `welcome`` gives `welcome`. */
function namesIn(entries: Entry[], field: string, marker: RegExp): string[] {
  return [...new Set(entries.flatMap((entry) => [...(entry.fields.get(field) ?? '').matchAll(marker)].map((match) => match[1] ?? '')))];
}

/** One line per name on one side only, saying what to do about it. */
function differences(inCode: readonly string[], inCatalogue: readonly string[], kind: { field: string; label: string; written: (name: string) => string }): string[] {
  return [
    ...inCode.filter((name) => !inCatalogue.includes(name)).map((name) => `The ${kind.label} "${name}" is not in ${CATALOGUE}. Under "## The catalogue", add an entry for its message (a "####" heading and the nine-row table, like its neighbours), or complete the entry it belongs to, with ${kind.written(name)} in the "${kind.field}" row.`),
    ...inCatalogue.filter((name) => !inCode.includes(name)).map((name) => `${CATALOGUE} names the ${kind.label} "${name}", which the code no longer has. Remove or correct it in the "${kind.field}" row of its entry.`),
  ];
}

/**
 * `docs/user-journeys.md` says what every message is for, who gets it, when and with whose consent.
 * The names come from the code, so a new email or category fails here until it is described. Notices
 * inside the apps have no such list, and are left to review.
 */
describe('the catalogue of messages in docs/user-journeys.md', () => {
  const entries = readEntries();

  it('has every email template', () => {
    const templates = readdirSync(`${REPOSITORY}${TEMPLATES}`).filter((file) => file.endsWith('.tsx')).map((file) => file.replace(/\.tsx$/, ''));
    expect(templates).toContain('welcome');
    expect(differences(templates, namesIn(entries, 'Code', /template `([^`]+)`/gi), { field: 'Code', label: 'email template', written: (name) => `Template \`${name}\`` })).toEqual([]);
  });

  it('has every category of optional email', () => {
    expect(differences(Object.values(EmailCategory), namesIn(entries, 'Consent', /email category `([^`]+)`/gi), { field: 'Consent', label: 'optional email category', written: (name) => `Email category \`${name}\`` })).toEqual([]);
  });

  it('places each recovery campaign under the switch that stops it', () => {
    for (const kind of ['bank', 'import']) {
      const entry = entries.find(({ fields }) => fields.get('Code')?.includes(`Template \`${kind}-recovery\``));
      expect(entry?.fields.get('Consent')).toContain(`Email category \`${EmailCategory.ACCOUNT_RECOVERY}\``);
      expect(entry?.fields.get('How we know it works')).toContain(`campaign \`${kind}_recovery\``);
    }
  });

  it('has every push category', () => {
    expect(differences(PUSH_CATEGORIES, namesIn(entries, 'Consent', /push category `([^`]+)`/gi), { field: 'Consent', label: 'push category', written: (name) => `Push category \`${name}\`` })).toEqual([]);
  });

  it('has every email campaign', () => {
    // An entry with several campaigns lists them after the word: campaign `a`, `b` or `c`.
    const named = namesIn(entries, 'How we know it works', /campaign ((?:`[^`]+`(?:, | or | and )?)+)/gi).flatMap((list) => [...list.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? ''));
    expect(differences(EMAIL_CAMPAIGNS, named, { field: 'How we know it works', label: 'email campaign', written: (name) => `campaign \`${name}\`` })).toEqual([]);
  });

  it('documents the first plan campaign under the tips unsubscribe category', () => {
    const plan = entries.find(({ fields }) => fields.get('Code')?.includes('Template `goal-first-plan`'));
    expect(plan?.fields.get('Consent')).toContain('Email category `GROWTH`');
    expect(plan?.fields.get('How we know it works')).toContain('campaign `goal_first_plan`');
  });

  it('documents the consent and campaign alongside the bank key lapse template', () => {
    const rescue = entries.find(({ fields }) => fields.get('Code')?.includes('`bank-key-lapse-rescue`'));
    expect(rescue?.fields.get('Consent')).toContain(`Email category \`${EmailCategory.GROWTH}\``);
    expect(rescue?.fields.get('How we know it works')).toContain('campaign `bank_key_lapse_rescue`');
  });

  it('distinguishes opening the first manual form from a confirmed entry under usage analytics', () => {
    const entry = entries.find(({ fields }) => fields.get('Code')?.includes('onboarding-create-account-route.tsx'));
    expect(entry?.fields.get('Consent')).toMatch(/usage analytics/i);
    expect(entry?.fields.get('How we know it works')).toContain('`onboarding_step_viewed`');
    expect(entry?.fields.get('How we know it works')).toContain('`first_manual_transaction_created`');
  });

  it('documents the optional first step alongside the existing invitation acceptance', () => {
    const guide = entries.find(({ fields }) => fields.get('Code')?.includes('HouseholdJoinGuide.tsx'));
    expect(guide?.fields.get('How we know it works')).toContain('`household_invite_accepted`');
    expect(guide?.fields.get('How we know it works')).toContain('nudge `household_join`');
  });

  it('fills every field of every entry', () => {
    const incomplete = entries.flatMap(({ fields, title }) => FIELDS
      .filter((name) => !fields.get(name))
      .map((name) => `"${title}" in ${CATALOGUE} needs its "${name}" row, like the other entries. Write "None" or "Not measured" when that is the answer.`));
    expect(incomplete).toEqual([]);
  });
});
