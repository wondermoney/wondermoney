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

const catalogue = readFileSync(`${REPOSITORY}${CATALOGUE}`, 'utf8');

/** Keep each group's index separate so a link in another entry cannot hide a missing index row. */
function readGroups() {
  const section = catalogue.split(/^## /m).find((part) => part.startsWith('The catalogue\n'));
  if (!section) throw new Error(`${CATALOGUE} has no "## The catalogue" section.`);
  return section.split(/^### /m).slice(1).map((group) => {
    const [index = '', ...blocks] = group.split(/^#### /m);
    const entries = blocks.map((block): Entry => {
      const [title = '', ...lines] = block.split('\n');
      const fields = new Map<string, string>();
      for (const line of lines) {
        const row = /^\| ([^|]+) \|(.*)\|$/.exec(line);
        if (!row) continue;
        const field = (row[1] ?? '').trim();
        if (fields.has(field)) throw new Error(`Duplicate "${field}" under "${title}" in ${CATALOGUE}. Check for a missing heading.`);
        fields.set(field, (row[2] ?? '').trim());
      }
      return { fields, title };
    });
    return { entries, index };
  });
}

// The catalogue uses English headings with spaces, hyphens and punctuation.
const anchor = (title: string) => title.toLowerCase().replace(/[^a-z0-9 -]/g, '').replaceAll(' ', '-');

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
  const groups = readGroups();
  const entries = groups.flatMap((group) => group.entries);

  it('links each entry from its group and resolves every heading link in the document', () => {
    const headings = [...catalogue.matchAll(/^#+ (.+)$/gm)].map((match) => anchor(match[1] ?? ''));
    const links = [...catalogue.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1] ?? '');
    expect(links.filter((link) => !headings.includes(link))).toEqual([]);
    const unlisted = groups.flatMap((group) => group.entries
      .filter(({ title }) => !group.index.includes(`](#${anchor(title)})`))
      .map(({ title }) => title));
    expect(unlisted).toEqual([]);
  });

  it('names the template, switch and campaign on each optional email, even when shared', () => {
    const optional = groups.find(({ index }) => index.startsWith('Optional emails\n'));
    if (!optional?.entries.length) throw new Error(`No optional email entries in ${CATALOGUE}.`);
    const missing: string[] = [];
    for (const { fields, title } of optional.entries) {
      if (!fields.get('Code')?.match(/template `[^`]+`/i)) missing.push(`${title} needs its template`);
      if (!fields.get('Consent')?.match(/email category `[^`]+`, on by default/i)) missing.push(`${title} needs its category and default`);
      if (!fields.get('How we know it works')?.match(/campaign `[^`]+`/i)) missing.push(`${title} needs its campaign`);
    }
    expect(missing).toEqual([]);
  });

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
