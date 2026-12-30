import { describe, expect, it } from 'vitest';

import { SupportedLanguages } from '@entity/Appuser';
import { BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { categoryLabel } from '@service/budget/category-label';
import { buildNarrativeSkeleton } from '@service/budget/monthly-story-narrative-skeleton';
import { CALENDAR_TEXT } from '@service/calendar/calendar-feed.service';
import { ENCRYPTED_EXPORT_README } from '@service/data-export/export-format';
import { type PushNotification, renderPush, renderWeekly } from '@service/push/push-messages';
import { importedAccountName } from '@service/transaction-import/imported-account-name';
import { accountLocale, COPY_LOCALES, copyLocale, type CopyLocale, formatEmailDay, formatEmailPercent, WEB_LOCALES } from '@utils/account-language';
import { SIGNUP_ROUTE_LOCALES } from '@validators/auth';

/*
 * Every text the server writes for a person has copy in every account language, and French and
 * German copy keep CONTRIBUTING.md's rules. The emails' own copy is checked in `packages/react-email`
 * (`pnpm check:copy`). A new language fails here until it has its own text everywhere.
 */
const LANGUAGES = Object.values(SupportedLanguages);

const budget = (state: 'at_limit' | 'near' | 'over') => ({ budgetKey: 1, categoryName: 'GROCERIES', isSystemCategory: true, month: 7, state, year: 2026 });
const PUSHES: PushNotification[] = [
  { kind: 'test' },
  { accountKey: 1, daysUntilDue: 0, kind: 'credit_card_due' },
  { accountKey: 1, daysUntilDue: 1, kind: 'credit_card_due' },
  { accountKey: 1, daysUntilDue: 3, kind: 'credit_card_due' },
  { budgets: [budget('at_limit')], kind: 'budget_alert' },
  { budgets: [budget('near')], kind: 'budget_alert' },
  { budgets: [budget('over')], kind: 'budget_alert' },
  { budgets: [budget('over'), { ...budget('near'), budgetKey: 2 }], kind: 'budget_alert' },
  { event: BankSyncAlertEventType.CONSENT_EXPIRING_1D, kind: 'bank_sync_alert' },
  { event: BankSyncAlertEventType.CONSENT_EXPIRING_7D, kind: 'bank_sync_alert' },
  { event: BankSyncAlertEventType.CONSENT_REVOKED, kind: 'bank_sync_alert' },
  { event: BankSyncAlertEventType.SYNC_FAILING, kind: 'bank_sync_alert' },
];

/** A month with every sentence the story can write, up or down. */
function storySentences(locale: CopyLocale, up: boolean): string[] {
  const [low, high] = ['1000', '1500.5'];
  const [baseline, subject] = up ? [low, high] : [high, low];
  const flat = { budgetPressure: null, categoryDeltas: [], incomeBaseline: '0', incomeSubject: '0', recurringChanges: [], savingsRateBaseline: null, savingsRateSubject: null, spendingBaseline: '0', spendingSubject: '0' };
  const direction = up ? ('increase' as const) : ('decrease' as const);
  const category = (categoryKey: number, displayName: string) => ({ baselineAmount: baseline, categoryKey, direction, displayName, isSystemCategory: true, percentOfBaseline: '150', subjectAmount: subject });
  const months = [
    { ...flat, spendingBaseline: baseline, spendingSubject: subject },
    { ...flat, incomeBaseline: baseline, incomeSubject: subject },
    { ...flat, categoryDeltas: [category(1, 'GROCERIES')], spendingBaseline: baseline, spendingSubject: subject },
    { ...flat, categoryDeltas: [category(1, 'GROCERIES'), category(2, 'FUEL')], spendingBaseline: baseline, spendingSubject: subject },
    { ...flat, savingsRateBaseline: up ? '12.5' : '28', savingsRateSubject: up ? '28' : '12.5' },
    { ...flat, budgetPressure: up ? ('over' as const) : ('near' as const) },
  ];
  return [...months.map((facts) => buildNarrativeSkeleton(facts, null, 'M', locale, 'EUR')), buildNarrativeSkeleton(flat, { baseline, subject }, 'M', locale, 'EUR')].flatMap(({ sentences }) => sentences);
}

/** Every server text of a language, by where it is written. */
const textsIn = (language: SupportedLanguages): Record<string, string[]> => {
  const locale = copyLocale(language);
  return {
    calendar: Object.values(CALENDAR_TEXT[locale]),
    importedAccount: [importedAccountName(' ', { fileName: null, language })],
    push: PUSHES.flatMap((notification) => {
      const { body, title } = renderPush(notification, locale);
      return [title, body];
    }),
    story: [...storySentences(locale, true), ...storySentences(locale, false)],
  };
};

describe('server copy in every account language', () => {
  it('gives each account language its own copy locale', () => {
    expect(new Set(LANGUAGES.map(copyLocale))).toEqual(new Set(COPY_LOCALES));
    expect(LANGUAGES).toHaveLength(COPY_LOCALES.length);
  });

  it.each(LANGUAGES.filter((language) => language !== SupportedLanguages.EN))('writes every text in %s, none left in English', (language) => {
    const english = textsIn(SupportedLanguages.EN);
    for (const [place, texts] of Object.entries(textsIn(language))) {
      expect(texts).toHaveLength(english[place]?.length ?? 0);
      expect(texts.filter((text, index) => text === english[place]?.[index])).toEqual([]);
    }
  });

  it('has a section per language in the README of a protected export', () => {
    expect(ENCRYPTED_EXPORT_README.split(/\n-{3,}\n/u)).toHaveLength(COPY_LOCALES.length);
  });
});

describe('French copy', () => {
  const NOT_FRENCH: readonly (readonly [RegExp, string])[] = [
    [/(?<!\p{L})(?:tu|toi|te|ton|tes)(?!\p{L})|(?<!\p{L})t[’'](?=\p{L})/iu, 'addresses the reader as "tu"'],
    [/\p{L}\((?:e|ne|se|te|trice|euse)s?\)|\p{L}·\p{L}/u, 'writes both genders'],
    [/'/u, 'has a straight apostrophe'],
    [/[^\u202f][;:!?»]|«(?!\u202f)/u, 'lacks the narrow no-break space'],
    [/[^\u00a0][%€]/u, 'lacks the no-break space before a symbol'],
    [/\d\.\d/u, 'has a decimal point'],
    [/(?<!\p{L})emails?(?!\p{L})/iu, 'writes "email"'],
  ];
  const readme = ENCRYPTED_EXPORT_README.split(/\n-{3,}\n/u).find((section) => section.trim().startsWith('Export de données')) ?? '';

  it('says vous, without a gender, in French typography', () => {
    const texts = [...Object.values(textsIn(SupportedLanguages.FR)).flat(), readme];
    expect(readme).not.toBe('');
    const problems = texts.flatMap((text) => NOT_FRENCH.filter(([pattern]) => pattern.test(text)).map(([, problem]) => `${problem}: ${text}`));
    expect(problems).toEqual([]);
  });

  it('names the categories in French', () => {
    expect(categoryLabel('GROCERIES', true, 'fr')).toBe('Courses');
    expect(categoryLabel('RENT_MORTGAGE', true, 'fr')).toBe('Loyer et prêt immobilier');
    expect(categoryLabel('Mes courses', false, 'fr')).toBe('Mes courses');
  });

  it('writes the first of the month as an ordinal, and percentages with a comma and a space', () => {
    const first = new Date('2026-12-01T12:00:00Z');
    expect(formatEmailDay(first, 'fr', 'UTC')).toBe('1er décembre');
    expect(formatEmailDay(new Date('2026-12-11T12:00:00Z'), 'fr', 'UTC')).toBe('11 décembre');
    expect(formatEmailDay(first, 'es', 'UTC')).toBe('1 de diciembre');
    expect(formatEmailPercent('12.5', 'fr')).toBe('12,5\u00a0%');
    expect(formatEmailPercent('12.5', 'pt')).toBe('12.5%');
  });
});

describe('German copy', () => {
  const NOT_GERMAN: readonly (readonly [RegExp, string])[] = [
    [/(?<!\p{L})(?:du|dich|dir|dein(?:e[mnrs]?)?|euch|euer|eure[mnrs]?)(?!\p{L})/iu, 'addresses the reader as "du"'],
    [/\p{L}(?:[:*_·(]|\/-?)in(?:nen)?(?!\p{L})|\p{Ll}Innen(?!\p{L})/u, 'writes both genders'],
    [/(?<!\p{L})bitte(?!\p{L})/iu, 'says "Bitte"'],
    [/['"”]/u, 'has a straight or English quotation mark'],
    [/ [–—-] /u, 'has a dash between clauses'],
    [/[^\u00a0][%€]/u, 'lacks the no-break space before a symbol'],
    [/\d\.\d\d?(?!\d)/u, 'has a decimal point'],
    [/(?<![\p{L}-])(?:email|mails?(?!\p{L}))/iu, 'writes "Email" or "Mail"'],
    [/\u00ad/u, 'has a soft hyphen'],
  ];
  const readme = ENCRYPTED_EXPORT_README.split(/\n-{3,}\n/u).find((section) => section.trim().startsWith('WonderMoney-Datenexport')) ?? '';

  it('says Sie, without a gender, in German typography', () => {
    const texts = [...Object.values(textsIn(SupportedLanguages.DE)).flat(), renderWeekly('ref', 'de').body, readme];
    expect(readme).not.toBe('');
    const problems = texts.flatMap((text) => NOT_GERMAN.filter(([pattern]) => pattern.test(text)).map(([, problem]) => `${problem}: ${text}`));
    expect(problems).toEqual([]);
  });

  it('names the categories in German', () => {
    expect(categoryLabel('GROCERIES', true, 'de')).toBe('Lebensmittel');
    expect(categoryLabel('RENT_MORTGAGE', true, 'de')).toBe('Miete und Immobilienkredit');
    expect(categoryLabel('Meine Einkäufe', false, 'de')).toBe('Meine Einkäufe');
  });

  it('writes days as ordinals, and percentages with a comma and a space', () => {
    expect(formatEmailDay(new Date('2026-12-01T12:00:00Z'), 'de', 'UTC')).toBe('1. Dezember');
    expect(formatEmailPercent('12.5', 'de')).toBe('12,5\u00a0%');
  });
});

describe('links into the web app', () => {
  it('open in the account language only where the web app has it, and in English otherwise', () => {
    for (const language of LANGUAGES) {
      const locale = copyLocale(language);
      const known = (WEB_LOCALES as readonly string[]).includes(locale);
      expect(accountLocale(language)).toBe(known ? locale : 'en');
    }
  });

  it('are the locales a sign-up can start from', () => {
    expect(SIGNUP_ROUTE_LOCALES).toEqual(WEB_LOCALES);
  });
});
