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
