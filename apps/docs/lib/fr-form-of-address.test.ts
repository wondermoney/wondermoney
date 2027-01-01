import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { getI18nProvider, uiKeys } from './i18n';

/*
 * The French pages address the reader as "vous", without a gender, and follow the same typography as
 * the app. These are the rules of `apps/web/i18n/fr-form-of-address.test.ts`, applied to prose; they
 * are explained in CONTRIBUTING.md and the terms are in docs/french-terms.md.
 */
const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  'address the reader as vous': [
    /(?<!\p{L})(?:tu|toi|ton|ta|tes|te)(?![\p{L}-])/iu,
    /(?<!\p{L})t[’'](?=\p{L})/iu,
    /(?:^|[.!?:…]\s+|\n)(?:Saisis|Choisis|Clique|Ajoute|Connecte|Vérifie|Réessaie|Essaie|Ouvre|Enregistre|Supprime|Sélectionne|Reviens|Crée|Regarde)(?![\p{L}-])/u,
  ],
  'do not give the reader a gender': [
    /\p{L}\((?:e|e\)?s|ne|ère|euse|rice)\)/iu,
    /\p{L}·(?:e|ne|ère|euse|rice)s?(?!\p{L})/iu,
    /(?:Êtes-vous|êtes-vous|Vous êtes|vous êtes) (?:sûre?|prête?|connectée?|inscrite?|invitée?|déconnectée?)(?!\p{L})/u,
    /(?<!\p{L})vous seule?(?!\p{L})/iu,
  ],
  'leave out Veuillez': [/(?<!\p{L})veuillez(?!\p{L})/iu],
  'use the curly apostrophe': [/'/u],
  'put a narrow no-break space before ; : ! ? and inside « »': [
    /(?<=[\p{L}\p{N})}»%€.…])[;!?](?!\p{L})/u,
    /(?<=[\p{L}\p{N})}»%€])\s*(?<!\u202F):(?=\s|$)/u,
    /[^\S\u202F][;:!?](?=\s|$)/u,
    /«(?!\u202F)/u,
    /(?<!\u202F)»/u,
  ],
  'put a no-break space before % and €': [
    /[\p{N}}][^\S\u00A0]*[%€](?!\p{L})/u,
  ],
  'write the ellipsis as one character': [/\.\.\./u],
  'keep dashes out of sentences': [/(?<!«)\s[—–]\s(?![»{])/u],
  'call it a clé Enable Banking or a clé de connexion bancaire': [
    /clés?\s+bancaires?/iu,
  ],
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
    .replace(/^(?:title|description): /gm, '')
    .replace(/`[^`\n]*`/g, 'Code')
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/\[#[^\]\n]*\]/g, '')
    .replace(/=\{[^}\n]*\}/g, '')
    .replace(/="([^"]*)"/g, '. $1')
    .replace(ENGLISH_NAMES, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .split('\n')
    .flatMap((line) => line.split('|'))
    .map((line) => line.replace(/[*[\]]/g, '').replace(/^[\s>#-]*(?:\d+\.\s)?\s*/, '').trim())
    .filter((line) => !/^[—-]*$/.test(line));
}

it('catches the wrong form in a page, and passes the right one', () => {
  for (const [wrong, right] of [
    ['1. **Choisis** un compte.', '1. **Choisissez** un compte.'],
    ['- Saisissez ton e-mail.', '- Saisissez votre e-mail.'],
    ['Si vous êtes connecté(e)', 'Après la connexion'],
    ['| Prêt·e | 3 |', '| Terminé | 3 |'],
    ['Veuillez patienter.', 'Patientez.'],
    ["L'autorisation expire.", 'L’autorisation expire.'],
    ['- **Objectif** : un montant', '- **Objectif**\u202F: un montant'],
    ['Mot de passe oublié ?', 'Mot de passe oublié\u202F?'],
    ['Sélectionnez « Suivant ».', 'Sélectionnez «\u202FSuivant\u202F».'],
    ['caption="Tout — en un coup d’œil"', 'caption="Tout en un coup d’œil"'],
    ['**Avec &lt;nom&gt;** : oui', '**Avec &lt;nom&gt;**, oui'],
    ['50 % utilisés', '50\u00A0% utilisés'],
    ['Votre clé bancaire', 'Votre [clé Enable Banking](/fr/docs/x "Titre")'],
  ] as const) {
    expect(prose(wrong).flatMap(breaks), wrong).not.toEqual([]);
    expect(prose(right).flatMap(breaks), right).toEqual([]);
  }
});

it('holds for every French page and navigation title', () => {
  const root = join(process.cwd(), 'content', 'docs', 'fr');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((file) => /\.mdx$|meta\.json$/.test(file));
  expect(files.length).toBeGreaterThan(0);
  const found = files.flatMap((file) => {
    const text = readFileSync(join(root, file), 'utf8');
    const lines = file.endsWith('.json') ? [(JSON.parse(text) as { title: string }).title] : prose(text);
    return lines.flatMap((line) => breaks(line).map((rule) => `${file}: ${rule}: ${line}`));
  });
  expect(found).toEqual([]);
});

it('holds for the French interface strings', () => {
  const translations = getI18nProvider('fr').translations ?? {};
  const strings = Object.values(uiKeys).map((key) => (translations as Record<string, string>)[key] ?? key);
  expect(strings.flatMap((text) => breaks(text).map((rule) => `${rule}: ${text}`))).toEqual([]);
});
