import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { getI18nProvider, uiKeys } from './i18n';

/*
 * The German pages address the reader as "Sie", without a gender, and follow the same typography as
 * the app. These are the rules of `apps/web/i18n/de-form-of-address.test.ts`, applied to prose;
 * they are explained in CONTRIBUTING.md and the terms are in docs/german-terms.md.
 */
const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  'address the reader as Sie': [
    /(?<!\p{L})(?:du|dich|dir|dein(?:e[mnrs]?)?|euch|euer|eure[mnrs]?)(?!\p{L})/iu,
    /(?:^|[.!?:…]\s+)(?:Gib|Wähle?|Klicke?|Tippe?|Füge?|Öffne|Prüfe?|Speichere|Erstelle|Versuche?|Melde|Verbinde|Lade|Nutze|Schau|Sieh|Trage?|Lösche?|Ändere|Zeig|Fasse?|Lege?|Lass|Geh|Importiere|Bestätige|Kopiere|Entferne|Warte|Erfahre|Scanne)(?![\p{L}-])/u,
  ],
  'write Sie, Ihr and Ihnen with a capital': [
    // "Wenn sie" and "Dann sie" speak of a thing; "Geben sie" gives an order.
    /(?:^|[.!?:…]\s+)(?!(?:Wenn|Dann|Denn) )\p{Lu}\p{Ll}*n sie(?!\p{L})/u,
    /(?<!\p{L})Sie (?:\p{L}+ ){0,3}ihr(?:e[mnrs]?)? (?:Konto|Konten|E-Mail|Passwort|Bank|Budget|Daten|Haushalt|Geld|Finanzen)(?!\p{L})/u,
  ],
  'do not give the reader a gender': [
    /\p{L}(?:[:*_/·]|\/-)in(?:nen)?(?!\p{L})/iu,
    /\p{Ll}(?<!Linked)In(?:nen)?(?!\p{L})/u,
    /(?<!\p{L})(?:Be)?[Nn]utzer(?:in(?:nen)?|n|s)?(?!\p{L})/u,
    /(?<!\p{L})(?:Anwender|Kunden?|Eigentümer)(?:in(?:nen)?|n|s)?(?!\p{L})/u,
  ],
  'leave out Bitte': [/(?<!\p{L})bitte(?!\p{L})/iu],
  'leave out the straight apostrophe': [/'/u],
  'set quotations in „…“': [/["”«»]/u, /(?:^|[\s(])“/u, /„[^“]*$/u],
  'put a no-break space before % and €': [/\p{N}[^\S\u00A0]*[%€](?!\p{L})/u, /€\s*\p{N}/u],
  'put a no-break space inside z. B.': [/(?<!\p{L})z\.(?!\u00A0B\.)/iu],
  'write the ellipsis as one character': [/\.\.\./u],
  'keep dashes out of sentences': [/\s[—–]\s/u],
  'call it a Bankanbindung, and its key an Enable-Banking-Schlüssel': [/Bankverbindung|Bankschlüssel/u],
};

/** Names of screens that exist only in English, with an apostrophe. */
const ENGLISH_NAMES = /Choose your application's environment/g;

const breaks = (text: string) =>
  Object.entries(RULES)
    .filter(([, patterns]) => patterns.some((pattern) => pattern.test(text)))
    .map(([rule]) => rule);

/** The prose of a page, line by line, without code, generated lists, link targets and markup. */
function prose(mdx: string): string[] {
  return mdx
    .replace(/\{\/\* rule-presets:start[\s\S]*?rule-presets:end \*\/\}/g, '')
    .replace(/^\s*```[\s\S]*?^\s*```/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/`[^`\n]*`/g, 'Code')
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/\[#[^\]\n]*\]/g, '')
    .replace(/=\{[^}\n]*\}/g, '')
    .replace(/="([^"]*)"/g, ': $1')
    .replace(ENGLISH_NAMES, '')
    .split('\n')
    .flatMap((line) => line.split('|'))
    .map((line) => line.replace(/[*[\]]/g, '').replace(/^[\s>#-]*(?:\d+\.\s)?\s*/, '').trim())
    .filter((line) => !/^[—-]*$/.test(line));
}

it('catches the wrong form in a page, and passes the right one', () => {
  for (const [wrong, right] of [
    ['1. **Wähle** ein Konto.', '1. **Wählen** Sie ein Konto.'],
    ['- Geben sie einen Namen ein.', '- Geben Sie einen Namen ein.'],
    ['Wählen sie ein Konto.', 'Wenn sie eingeschaltet ist, kommt ein Code.'],
    ['| Nutzer:innen | 3 |', '| Mitglieder | 3 |'],
    ['Wählen Sie "Weiter".', 'Wählen Sie „Weiter“.'],
    ['caption="Alles – auf einen Blick"', 'caption="Alles auf einen Blick"'],
    ['Zu 50 % genutzt', 'Zu 50\u00A0% genutzt'],
    ['Ihre Bankverbindung', 'Ihre [Bankanbindung](/de/docs/x "Titel")'],
  ] as const) {
    expect(prose(wrong).flatMap(breaks), wrong).not.toEqual([]);
    expect(prose(right).flatMap(breaks), right).toEqual([]);
  }
});

it('holds for every German page and navigation title', () => {
  const root = join(process.cwd(), 'content', 'docs', 'de');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((file) => /\.mdx$|meta\.json$/.test(file));
  expect(files.length).toBeGreaterThan(0);
  const found = files.flatMap((file) => {
    const text = readFileSync(join(root, file), 'utf8');
    const lines = file.endsWith('.json') ? [(JSON.parse(text) as { title: string }).title] : prose(text);
    return lines.flatMap((line) => breaks(line).map((rule) => `${file}: ${rule}: ${line}`));
  });
  expect(found).toEqual([]);
});

it('holds for the German interface strings', () => {
  const translations = getI18nProvider('de').translations ?? {};
  const strings = Object.values(uiKeys).map((key) => (translations as Record<string, string>)[key] ?? key);
  expect(strings.flatMap((text) => breaks(text).map((rule) => `${rule}: ${text}`))).toEqual([]);
});
