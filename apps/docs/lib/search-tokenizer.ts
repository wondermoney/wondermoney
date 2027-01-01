/** Articles and prepositions that Italian joins to the next word: "l'archiviazione", "dell'account". */
const ELISION = /(?<!\p{L})(?:l|un|d|c|s|n|all|dall|dell|nell|sull|coll|quell|quest|bell|sant|tutt|mezz|anch|com|dov|cos|senz)['’](?=\p{L})/giu;

/**
 * The words search indexes and looks up in Italian text: lower case, without accents, and without
 * the elided word before an apostrophe. The search engine's own tokenizers keep "l'archiviazione"
 * whole, so a search for "archiviazione" would miss it.
 */
export function italianWords(text: string): string[] {
  const words = text
    .replace(ELISION, ' ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}_]+(?:['’-][\p{L}\p{N}_]+)*/gu);
  return words ?? [];
}

/** `italianWords` as a tokenizer for Fumadocs' search. */
export const italianTokenizer = {
  language: 'italian',
  normalizationCache: new Map<string, string>(),
  tokenize: (text: string) => italianWords(text),
};

/** Without umlauts, whether typed "ü" or "ue"; the "ue" of "neue", "Steuer" and "Quelle" is none. */
function foldUmlauts(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}|\u00AD/gu, '')
    .replace(/(?<![aeoq])([aou])e/g, '$1');
}

/**
 * Endings German adds to a noun or an adjective ("Regeln", "Konten", "geteiltes"), each with the
 * letters that must stay before it. "er" needs more, so that "Server" does not become "Service".
 */
const ENDINGS = [/(?<=.{3})(?:em|en|es|e|o|s)$/, /(?<=.{5})er$/, /(?<=.{3}[lr])n$/];

function germanStem(word: string): string {
  for (const ending of ENDINGS) {
    const stem = word.replace(ending, '');
    if (stem !== word) return germanStem(stem);
  }
  return word;
}

/**
 * The words search indexes and looks up in German text: lower case, without umlauts or endings, and
 * with the parts of a hyphenated word on their own, so that "Schlüssel" finds
 * "Enable-Banking-Schlüssel" and "Konto" finds "Konten".
 */
export function germanWords(text: string): string[] {
  return (foldUmlauts(text).match(/[\p{L}\p{N}_]+/gu) ?? []).map(germanStem);
}

/** `germanWords` as a tokenizer for Fumadocs' search. */
export const germanTokenizer = {
  language: 'german',
  normalizationCache: new Map<string, string>(),
  tokenize: (text: string) => germanWords(text),
};

/** The words French shortens before a vowel: "l’autorisation", "qu’un", "jusqu’ici". */
const FRENCH_ELISION = /(?<!\p{L})(?:[lcdjmnst]|(?:jus|lors|puis|quoi)?qu)['’](?=\p{L})/giu;

/** A plural or feminine word as its shortest form: "comptes" as "compt", "mensuelles" as "mensuel". */
function frenchStem(word: string): string {
  return word
    .replace(/(?<=.{2})eaux$/, 'eau')
    .replace(/(?<=.{2})aux$/, 'al')
    .replace(/(?<=.{2})[sx]$/, '')
    .replace(/(?<=.{2})e{1,2}$/, '')
    .replace(/(?<=.{3})([lnt])\1$/, '$1');
}

/**
 * The words search indexes and looks up in French text: lower case, without accents, elided words
 * or the endings of a plural or a feminine, and with the parts of a hyphenated word on their own, so
 * that "autorisation" finds "l’autorisation" and "compte" finds "comptes".
 */
export function frenchWords(text: string): string[] {
  const words = text
    .replace(FRENCH_ELISION, ' ')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}_]+/gu);
  return (words ?? []).map(frenchStem);
}

/** `frenchWords` as a tokenizer for Fumadocs' search. */
export const frenchTokenizer = {
  language: 'french',
  normalizationCache: new Map<string, string>(),
  tokenize: (text: string) => frenchWords(text),
};
