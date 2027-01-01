import nativeText from './native/de.json'
import de from './resources/de.json'

/** The app's copy, and the texts iOS shows for it. */
const copy = { ...de, native: nativeText }

/*
 * German copy addresses the reader as "Sie" ("Geben Sie Ihre E-Mail-Adresse ein"), never as "du",
 * and without a gender: "Sie sind angemeldet", never "Nutzer:in". The typography is as strict:
 * „…“ for quotation marks with ‚…‘ inside them, no straight apostrophe, a no-break space (U+00A0)
 * before a percent or a euro sign and inside "z. B.", and no dash between clauses. The rules are in
 * CONTRIBUTING.md and the terms in docs/german-terms.md. "Verbinde" is also the first person and
 * "Tag" is also a day: a message that means those goes in EXCEPTIONS. (The web copy has a list of
 * its own.)
 */
const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  'address the reader as Sie': [
    /(?<!\p{L})(?:du|dich|dir|dein(?:e[mnrs]?)?|euch|euer|eure[mnrs]?)(?!\p{L})/iu,
    /(?:^|[.!?:…]\s+|\n)(?:Gib|Wähl|Wähle|Tippe?|Klicke?|Füge?|Verbinde|Prüfe?|Versuche?|Öffne|Speichere?|Lösche?|Melde?|Erstelle?|Importiere|Sieh|Schau|Lade?|Lege?|Entferne)(?![\p{L}-])/u,
    // "sie" and "ihr" at the start of a sentence are ambiguous; after an imperative they are not.
    /(?:^|[.!?:]\s+)(?:\p{Lu}\p{Ll}+en) sie(?!\p{L})/u,
  ],
  'do not give the reader a gender': [
    /\p{L}[:*_/·]-?in(?:nen)?(?!\p{L})/u,
    /\p{Ll}Innen(?!\p{L})/u,
    /\p{L}\(in(?:nen)?\)/u,
  ],
  'leave out Bitte': [/(?<!\p{L})bitte(?!\p{L})/iu],
  'use „…“ and no straight quotes or apostrophes': [
    /['"«»”]/u,
    /“(?=\p{L})/u,
    /„(?![^“]*“)/u,
  ],
  'put a no-break space before % and €': [/[\p{N}}][^\S\u00A0]*[%€](?!\p{L})/u],
  'put a no-break space inside z. B.': [/(?<!\p{L})(?:z\.[^\S\u00A0]*B\.|d\.[^\S\u00A0]*h\.|u\.[^\S\u00A0]*a\.)/u],
  'write the ellipsis as one character, with no space before it': [/\.\.\./u, /\s…(?!\p{L})/u],
  'keep dashes out of sentences': [/\p{L}\s*[—–]\s*(?=\p{L})/u],
  'join a name to its noun with a hyphen': [
    /(?:Enable Banking|WonderMoney|SimpleFIN) (?:Schlüssel|Konto|Konten|Server|App|Zugang|Passwort)(?!\p{L})/u,
  ],
  'use the words of docs/german-terms.md': [
    /Bankverbindung|Bankschlüssel|(?<!\p{L})Buchung|(?<!\p{L})[Uu]nkategorisiert|Abonnement|Rückerstattung|Synchronisation|[Ee]inloggen|[Ee]ingeloggt|(?<!\p{L})Login|(?<!\p{L})Handy|(?<!\p{L})E[Mm]ail|(?<!\p{L})Insight|Einblick|Kandidat/u,
    /(?<!\p{L})[Nn]utzer|[Bb]enutzer/u,
  ],
}

/** Keys of German strings that break a rule on purpose, with the reason. */
const EXCEPTIONS: Record<string, string> = {
  'banking.keySetup.fields.gdprEmail': 'The name of a field on Enable Banking’s own page, which is in English',
}

const leaves = (value: unknown, prefix = ''): [string, string][] => {
  if (typeof value === 'string') return [[prefix, value]]
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  )
}

const breaks = (message: string) => Object.entries(RULES)
  .filter(([, patterns]) => patterns.some((pattern) => pattern.test(message)))
  .map(([rule]) => rule)

describe('German form of address and typography', () => {
  it('follows the German copy rules', () => {
    const found = leaves(copy)
      .filter(([key]) => !(key in EXCEPTIONS))
      .flatMap(([key, message]) => breaks(message).map((rule) => `${key}: ${rule}: ${message}`))

    // Fix the German, or list the key in EXCEPTIONS with a reason.
    expect(found).toEqual([])
  })

  it.each([
    ['Gib deine E-Mail-Adresse ein', 'Geben Sie Ihre E-Mail-Adresse ein'],
    ['Tippe hier', 'Tippen Sie hier'],
    ['Prüfen sie Ihre Eingaben', 'Prüfen Sie Ihre Eingaben'],
    ['Andere Nutzer:innen', 'Andere Personen'],
    ['Die Inhaber/in', 'Inhaber'],
    ['Bitte erneut versuchen', 'Versuchen Sie es erneut'],
    ['"Haushalt" öffnen', '„Haushalt“ öffnen'],
    ['“Haushalt” öffnen', '„Haushalt“ öffnen'],
    ["So geht's", 'So geht’s'],
    ['{{percent}} %', '{{percent}}\u00A0%'],
    ['Noch 5 €', 'Noch 5\u00A0€'],
    ['z. B. Girokonto', 'z.\u00A0B. Girokonto'],
    ['Wird geladen...', 'Wird geladen…'],
    ['Wird geladen …', 'Wird geladen…'],
    ['Nichts da – versuchen Sie es erneut', 'Nichts da. Versuchen Sie es erneut.'],
    ['Ihr Enable Banking Schlüssel', 'Ihr Enable-Banking-Schlüssel'],
    ['Ihre Bankverbindung', 'Ihre Bankanbindung'],
    ['Neue Rückerstattung', 'Neue Erstattung'],
  ])('catches %j and passes %j', (wrong, right) => {
    expect(breaks(wrong)).not.toEqual([])
    expect(breaks(right)).toEqual([])
  })

  it('leaves a range, a missing figure and a booked entry alone', () => {
    expect(breaks('{{start}} – {{end}}, 15–25\u00A0%, dort steht —, Umbuchung')).toEqual([])
  })

  it('lists only exceptions that still exist and still break a rule', () => {
    const all = new Map(leaves(copy))
    const stale = Object.keys(EXCEPTIONS).filter((key) => breaks(all.get(key) ?? '').length === 0)

    expect(stale).toEqual([])
  })
})
