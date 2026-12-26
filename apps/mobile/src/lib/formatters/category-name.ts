import type { TFunction } from 'i18next'

/**
 * Category names as the system displays them.
 *
 * The API returns some category names in caps (`HOUSING`) and others in
 * sentence case (`Groceries`), so the same category rendered as "Housing" in
 * the picker and "HOUSING" in the net-worth insight on the same session. The
 * system has one house style for a label and it is not shouting
 * (`DESIGN.md`'s Typography section — sentence case only).
 *
 * Only all-caps words are touched, and only words longer than three letters —
 * so `ETF`, `IVA` and `USD` are left as the acronyms they are.
 *
 * The reports endpoints go further and return the raw key (`RENT_MORTGAGE`,
 * `CAFE_RESTAURANTS_BARS`), so underscores become spaces first.
 */
const ACRONYM_MAX = 3

/**
 * Short words that are not acronyms.
 *
 * The acronym guard protects `TV` and `ETF` by leaving short all-caps words
 * alone — which also protected the `AND` in `HOBBIES_AND_LEISURE`, so it
 * rendered as "Hobbies AND Leisure".
 */
const JOINING_WORDS = new Set(['and', 'or', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'a', 'an', 'per'])

export function formatCategoryName(name: string): string {
  return name
    .replace(/_/g, ' ')
    .split(/(\s+|&|·|\/|-)/)
    .map((part) => {
      const word = part.trim()
      if (!word) return part
      if (JOINING_WORDS.has(word.toLocaleLowerCase())) {
        return part.replace(word, word.toLocaleLowerCase())
      }
      if (word.length <= ACRONYM_MAX) return part
      if (word !== word.toLocaleUpperCase() || word === word.toLocaleLowerCase()) return part
      return part.replace(word, word.charAt(0) + word.slice(1).toLocaleLowerCase())
    })
    .join('')
}

/**
 * A system category's `categories.system.*` key: `HOBBIES_AND_LEISURE` reads `hobbies-and-leisure`.
 */
export const systemCategoryKey = (name: string): string => (
  name.trim().toLowerCase().replace(/[_\s&]+/g, '-').replace(/[^a-z0-9-]/g, '')
)

const PATH_SEPARATOR = ' / '

/** The shape the API stores a system category's name in: an upper-case key (`GYM_AND_SPORTS`). */
const looksLikeSystemKey = (name: string) => /^[A-Z0-9_&\s]+$/.test(name) && /[A-Z]/.test(name)

/**
 * A category name in the person's language, for every screen that gets the name without the
 * category itself: budgets, insights, pending changes, transactions and reports all receive a system
 * category as its stored key (`STREAMING_SERVICES`). A key with a translation shows it ("Serviços
 * de streaming"). A person's own category keeps its name; one in all caps without a translation
 * is only brought down from all caps by {@link formatCategoryName}.
 *
 * A person's own category can be called like a built-in one. Pass `isSystemCategory` where the
 * answer has it: false keeps the name as written; without it, the name alone decides.
 */
export function translateCategoryName(name: string, t: TFunction, isSystemCategory?: boolean | null): string {
  if (isSystemCategory === false) return name
  // A subcategory can come with its main category, "FOOD / GROCERIES": each side on its own.
  if (name.includes(PATH_SEPARATOR)) return name.split(PATH_SEPARATOR).map((part) => translateCategoryName(part, t)).join(PATH_SEPARATOR)
  if (!looksLikeSystemKey(name)) return name
  return t(`categories.system.${systemCategoryKey(name)}`, { defaultValue: formatCategoryName(name) })
}
