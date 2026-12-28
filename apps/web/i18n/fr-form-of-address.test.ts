/// <reference types="vite/client" />
import assert from "node:assert/strict";

import { test } from "vitest";

type Messages = Record<string, unknown>;

/*
 * French copy addresses the reader as "vous" ("Saisissez votre e-mail"), never
 * as "tu" ("Saisis ton e-mail"), and without a gender: "Connexion réussie",
 * never "Vous êtes connecté(e)". The typography is as strict: a curly
 * apostrophe (a straight one starts a quoted passage in an ICU message), a
 * narrow no-break space (U+202F) before `;`, `:`, `!` and `?` and inside « »,
 * and a no-break space before a percent or a euro sign. The rules are in
 * CONTRIBUTING.md and the terms in docs/french-terms.md. "Ton" is also a
 * colour's tone, and "Ajoute" also "adds": a message that means those goes in
 * EXCEPTIONS.
 */
const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  "address the reader as vous": [
    /(?<!\p{L})(?:tu|toi|ton|ta|tes|te)(?![\p{L}-])/iu,
    /(?<!\p{L})t[’'](?=\p{L})/iu,
    /(?:^|[.!?:…]\s+|\n)(?:Saisis|Choisis|Clique|Ajoute|Connecte|Vérifie|Réessaie|Essaie|Ouvre|Enregistre|Supprime|Sélectionne|Reviens|Crée|Regarde)(?![\p{L}-])/u,
  ],
  "do not give the reader a gender": [
    /\p{L}\((?:e|e\)?s|ne|ère|euse|rice)\)/iu,
    /\p{L}·(?:e|ne|ère|euse|rice)s?(?!\p{L})/iu,
    /(?:Êtes-vous|êtes-vous|Vous êtes|vous êtes) (?:sûre?|prête?|connectée?|inscrite?|invitée?|déconnectée?)(?!\p{L})/u,
    /(?<!\p{L})vous seule?(?!\p{L})/iu,
  ],
  "leave out Veuillez": [/(?<!\p{L})veuillez(?!\p{L})/iu],
  "use the curly apostrophe": [/'/u],
  "put a narrow no-break space before ; : ! ? and inside « »": [
    /(?<=[\p{L}\p{N})}»%€.…])[;!?](?!\p{L})/u,
    /(?<=[\p{L}\p{N})}»%€])\s*(?<!\u202F):(?=\s|$)/u,
    /[^\S\u202F][;:!?](?=\s|$)/u,
    /«(?!\u202F)/u,
    /(?<!\u202F)»/u,
  ],
  "put a no-break space before % and €": [
    /[\p{N}}][^\S\u00A0]*[%€](?!\p{L})/u,
  ],
  "write the ellipsis as one character": [/\.\.\./u],
  "keep dashes out of sentences": [/(?<!«)\s[—–]\s(?![»{])/u],
  "call it a clé Enable Banking or a clé de connexion bancaire": [
    /clés?\s+bancaires?/iu,
  ],
};

/** `file:key` of fr messages that break a rule on purpose, with the reason. */
const EXCEPTIONS: Record<string, string> = Object.fromEntries(
  [
    "calculator-handoff.json:calculatorHandoff.addsCategory",
    "loans.json:loans.detail.adjustment.typeHelp.CAPITALIZED_INTEREST",
    "loans.json:loans.detail.adjustment.typeHelp.FEE",
    "loans.json:loans.detail.adjustment.typeHelp.PRINCIPAL_INCREASE",
  ].map((id) => [id, "“Ajoute” says what the choice does; it is not an order"]),
);

const catalogFiles = import.meta.glob<Messages>("../messages/fr/*.json", {
  eager: true,
  import: "default",
});

function leaves(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Messages).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

const messages = Object.entries(catalogFiles).flatMap(([path, catalog]) =>
  leaves(catalog).map(
    ([key, message]) => [`${path.split("/").at(-1)!}:${key}`, message] as const,
  ),
);

const breaks = (message: string) =>
  Object.entries(RULES)
    .filter(([, patterns]) => patterns.some((pattern) => pattern.test(message)))
    .map(([rule]) => rule);

test("the rules catch the wrong form and pass the right one", () => {
  for (const [wrong, right] of [
    ["Saisis ton e-mail", "Saisissez votre e-mail"],
    ["Vous êtes connecté(e)", "Connexion réussie"],
    ["Prêt·e à commencer ?", "Commencez quand vous voulez"],
    ["Vous seul voyez ce compte", "Ce compte n’est visible que par vous"],
    ["Veuillez saisir un montant valide", "Saisissez un montant valide"],
    ["Vue d'ensemble", "Vue d’ensemble"],
    ["Supprimer ce compte ?", "Supprimer ce compte\u202F?"],
    ["Supprimer ce compte?", "Supprimer ce compte\u202F?"],
    ["Compte : {name}", "Compte\u202F: {name}"],
    ["« {name} »", "«\u202F{name}\u202F»"],
    ["{percent} %", "{percent}\u00A0%"],
    ["Chargement...", "Chargement…"],
    ["Rien à voir — réessayez", "Rien à voir, réessayez"],
    ["Votre clé bancaire", "Votre clé Enable Banking"],
  ]) {
    assert.notDeepEqual(breaks(wrong), [], wrong);
    assert.deepEqual(breaks(right), [], right);
  }
  // Times and ICU arguments hold colons and quotes of their own.
  assert.deepEqual(breaks("À 14:30, {count, plural, one {# ligne} other {# lignes}}"), []);
});

test("fr messages follow the French copy rules", () => {
  assert.ok(messages.length > 0, "no fr message files found");
  const found = messages.flatMap(([id, message]) =>
    id in EXCEPTIONS
      ? []
      : breaks(message).map((rule) => `${id}: ${rule}: ${message}`),
  );
  assert.deepEqual(
    found,
    [],
    "Fix the French, or list the key in EXCEPTIONS with a reason",
  );
});

test("every fr exception still exists and still breaks a rule", () => {
  const all = new Map<string, string>(messages);
  for (const id of Object.keys(EXCEPTIONS)) {
    const message = all.get(id);
    assert.ok(message !== undefined, `${id} is listed in EXCEPTIONS but no longer exists`);
    assert.notDeepEqual(
      breaks(message),
      [],
      `${id} is listed in EXCEPTIONS but follows the rules; remove it`,
    );
  }
});
