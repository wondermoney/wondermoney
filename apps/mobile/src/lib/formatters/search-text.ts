/** A text as a search compares it: no capitals, accents or apostrophes, which people leave out when they type. */
const searchText = (text: string): string => text
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\p{M}'‘’ʻ]/gu, '')
  // These two letters have no accent to take off.
  .replace(/ł/g, 'l')
  .replace(/ß/g, 'ss')

/** Whether every word typed is somewhere in the texts of an option. Nothing typed finds them all. */
export function matchesSearch(query: string, texts: readonly string[]): boolean {
  const within = texts.map(searchText)
  return searchText(query).trim().split(/\s+/).every((word) => within.some((text) => text.includes(word)))
}
