import nativeText from './native/fr.json'
import fr from './resources/fr.json'

/** The app's copy, and the texts iOS shows for it. */
const copy = { ...fr, native: nativeText }

/*
 * French copy addresses the reader as "vous" ("Saisissez votre e-mail"), never as "tu" ("Saisis
 * ton e-mail"), and without a gender: "Connexion réussie", never "Vous êtes connecté(e)". The
 * typography is as strict: a curly apostrophe, a narrow no-break space (U+202F) before `;`, `:`,
 * `!` and `?` and inside « », and a no-break space before a percent or a euro sign. The rules are
 * in CONTRIBUTING.md and the terms in docs/french-terms.md. "Ton" is also a colour's tone, and
 * "Ajoute" also "adds": a message that means those goes in EXCEPTIONS. (The web copy has the same
 * list.)
 */
const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  'address the reader as vous': [
    /(?<!\p{L})(?:tu|toi|ton|ta|tes|te)(?![\p{L}-])/iu,
    /(?<!\p{L})t[’'](?=\p{L})/iu,
    /(?:^|[.!?:…]\s+|\n)(?:Saisis|Choisis|Clique|Touche|Ajoute|Connecte|Vérifie|Réessaie|Essaie|Ouvre|Enregistre|Supprime|Sélectionne|Reviens|Crée|Regarde)(?![\p{L}-])/u,
  ],
  'do not give the reader a gender': [
    /\p{L}\((?:e|e\)?s|ne|ère|euse|rice)\)/iu,
    /\p{L}·(?:e|ne|ère|euse|rice)s?(?!\p{L})/iu,
    /(?:Êtes-vous|êtes-vous|Vous êtes|vous êtes) (?:sûre?|prête?|connectée?|inscrite?|invitée?|déconnectée?|désabonnée?)(?!\p{L})/u,
    /(?<!\p{L})vous (?:a|ont) invitée?(?!\p{L})/iu,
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
  'put a no-break space before % and €': [/[\p{N}}][^\S\u00A0]*[%€](?!\p{L})/u],
  'write the ellipsis as one character': [/\.\.\./u],
  'keep dashes out of sentences': [/(?<!«)\s[—–]\s(?![»{])/u],
  'call it a clé Enable Banking or a clé de connexion bancaire': [/clés?\s+bancaires?/iu],
}

/** Keys of French strings that break a rule on purpose, with the reason. */
const EXCEPTIONS: Record<string, string> = {}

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

describe('French form of address and typography', () => {
  it('follows the French copy rules', () => {
    const found = leaves(copy)
      .filter(([key]) => !(key in EXCEPTIONS))
      .flatMap(([key, message]) => breaks(message).map((rule) => `${key}: ${rule}: ${message}`))

    // Fix the French, or list the key in EXCEPTIONS with a reason.
    expect(found).toEqual([])
  })

  it.each([
    ['Saisis ton e-mail', 'Saisissez votre e-mail'],
    ['Touche pour réessayer', 'Touchez pour réessayer'],
    ['Vous êtes connecté(e)', 'Connexion réussie'],
    ['Prêt·e à commencer\u202F?', 'Commencez quand vous voulez'],
    ['La personne qui vous a invité', 'La personne à l’origine de l’invitation'],
    ['Visible par vous seul', 'Visible par vous uniquement'],
    ['Veuillez saisir un montant valide', 'Saisissez un montant valide'],
    ["Vue d'ensemble", 'Vue d’ensemble'],
    ['Supprimer ce compte ?', 'Supprimer ce compte\u202F?'],
    ['Supprimer ce compte?', 'Supprimer ce compte\u202F?'],
    ['Compte : {{name}}', 'Compte\u202F: {{name}}'],
    ['« {{name}} »', '«\u202F{{name}}\u202F»'],
    ['{{percent}} %', '{{percent}}\u00A0%'],
    ['Chargement...', 'Chargement…'],
    ['Rien à voir — réessayez', 'Rien à voir, réessayez'],
    ['Votre clé bancaire', 'Votre clé Enable Banking'],
  ])('catches %j and passes %j', (wrong, right) => {
    expect(breaks(wrong)).not.toEqual([])
    expect(breaks(right)).toEqual([])
  })

  it('leaves the colon of a time and of a placeholder alone', () => {
    expect(breaks('À 14:30, {{count}} lignes')).toEqual([])
  })

  it('lists only exceptions that still exist and still break a rule', () => {
    const all = new Map(leaves(copy))
    const stale = Object.keys(EXCEPTIONS).filter((key) => breaks(all.get(key) ?? '').length === 0)

    expect(stale).toEqual([])
  })
})
