/// <reference types="vite/client" />
import assert from "node:assert/strict";

import { test } from "vitest";

type Messages = Record<string, unknown>;

/*
 * German copy addresses the reader as "Sie" ("Geben Sie Ihre E-Mail-Adresse
 * ein"), never as "du" ("Gib deine E-Mail-Adresse ein"), and without a gender:
 * neither "Nutzer:in" nor "der Nutzer" for everyone. The typography is as
 * strict: no apostrophe (a straight one starts a quoted passage in an ICU
 * message), „…“ for quotations, a no-break space (U+00A0) before a percent or a
 * euro sign and inside "z. B.", and the ellipsis as one character. The rules
 * are in CONTRIBUTING.md and the terms in docs/german-terms.md. The lower-case
 * "sie" and "ihr" are other words, so the rules catch them only after an order
 * ("Geben sie"). A message that breaks a rule on purpose goes in EXCEPTIONS.
 */
const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  "address the reader as Sie": [
    /(?<!\p{L})(?:du|dich|dir|dein(?:e[mnrs]?)?|euch|euer|eure[mnrs]?)(?!\p{L})/iu,
    /(?:^|[.!?:…]\s+|\n)(?:Gib|Wähle?|Klicke?|Tippe?|Füge?|Öffne|Prüfe?|Speichere|Erstelle|Versuche?|Melde|Verbinde|Lade|Nutze|Schau|Sieh|Trage?|Lösche?|Ändere|Zeig|Fasse?|Lege?|Lass|Geh|Importiere|Bestätige|Kopiere|Entferne|Warte|Erfahre|Scanne)(?![\p{L}-])/u,
  ],
  "write Sie, Ihr and Ihnen with a capital": [
    /(?:^|[.!?:…]\s+|\n)\p{Lu}\p{Ll}*n sie(?!\p{L})/u,
    /(?<!\p{L})Sie (?:\p{L}+ ){0,3}ihr(?:e[mnrs]?)? (?:Konto|Konten|E-Mail|Passwort|Bank|Budget|Daten|Haushalt|Geld|Finanzen)(?!\p{L})/u,
  ],
  "do not give the reader a gender": [
    /\p{L}(?:[:*_/·]|\/-)in(?:nen)?(?!\p{L})/iu,
    /\p{Ll}(?<!Linked)In(?:nen)?(?!\p{L})/u,
    /(?<!\p{L})(?:Be)?[Nn]utzer(?:in(?:nen)?|n|s)?(?!\p{L})/u,
    /(?<!\p{L})(?:Anwender|Kunden?|Eigentümer)(?:in(?:nen)?|n|s)?(?!\p{L})/u,
  ],
  "leave out Bitte": [/(?<!\p{L})bitte(?!\p{L})/iu],
  "leave out the straight apostrophe": [/'/u],
  "set quotations in „…“": [/["”«»]/u, /(?:^|[\s(])“/u, /„[^“]*$/u],
  "put a no-break space before % and €": [
    /[\p{N}}#][^\S\u00A0]*[%€](?!\p{L})/u,
    /€\s*[\p{N}{]/u,
  ],
  "put a no-break space inside z. B.": [/(?<!\p{L})z\.(?!\u00A0B\.)/iu],
  "write the ellipsis as one character": [/\.\.\./u],
  "keep dashes out of sentences": [/(?<!\})\s[—–]\s/u, /\s[—–]\s(?!\{)/u],
  "call it a Bankanbindung, and its key an Enable-Banking-Schlüssel": [
    /Bankverbindung|Bankschlüssel/u,
  ],
};

/** `file:key` of de messages that break a rule on purpose, with the reason. */
const EXCEPTIONS: Record<string, string> = {};

const catalogFiles = import.meta.glob<Messages>("../messages/de/*.json", {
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
    ["Gib deine E-Mail-Adresse ein", "Geben Sie Ihre E-Mail-Adresse ein"],
    ["Wähle ein Konto aus", "Wählen Sie ein Konto aus"],
    ["Geben sie einen Namen ein", "Geben Sie einen Namen ein"],
    ["Melden Sie sich in ihrem Konto an", "Melden Sie sich in Ihrem Konto an"],
    ["Nutzer:innen einladen", "Mitglieder einladen"],
    ["NutzerInnen einladen", "Mitglieder einladen"],
    ["Mitglieder können andere Nutzer einladen", "Mitglieder können andere einladen"],
    ["Bitte geben Sie einen gültigen Betrag ein", "Geben Sie einen gültigen Betrag ein"],
    ["So geht's", "So geht es"],
    ['"{name}" löschen?', "„{name}“ löschen?"],
    ["„{name}” löschen?", "„{name}“ löschen?"],
    ["{percent} %", "{percent}\u00A0%"],
    ["1.200 €", "1.200\u00A0€"],
    ["z. B. Miete", "z.\u00A0B. Miete"],
    ["Wird geladen...", "Wird geladen…"],
    ["Nichts zu sehen – versuchen Sie es erneut", "Nichts zu sehen, versuchen Sie es erneut"],
    ["Ihre Bankverbindung", "Ihre Bankanbindung"],
  ]) {
    assert.notDeepEqual(breaks(wrong), [], wrong);
    assert.deepEqual(breaks(right), [], right);
  }
  // A range between two values, and "sie" for the accounts.
  assert.deepEqual(breaks("{start} – {end}"), []);
  assert.deepEqual(breaks("Wählen Sie die Konten aus, bevor Sie sie importieren."), []);
});

test("de messages follow the German copy rules", () => {
  assert.ok(messages.length > 0, "no de message files found");
  const found = messages.flatMap(([id, message]) =>
    id in EXCEPTIONS
      ? []
      : breaks(message).map((rule) => `${id}: ${rule}: ${message}`),
  );
  assert.deepEqual(
    found,
    [],
    "Fix the German, or list the key in EXCEPTIONS with a reason",
  );
});

test("every de exception still exists and still breaks a rule", () => {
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
