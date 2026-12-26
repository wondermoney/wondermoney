import type { Category } from "../api/category/useCategories";

export const getAllCategories = (
  categories: Category[],
): {
  key: Category["categoryKey"];
  name: Category["name"];
  isSystemCategory: Category["isSystemCategory"];
}[] => {
  const _categories: {
    key: Category["categoryKey"];
    name: Category["name"];
    isSystemCategory: Category["isSystemCategory"];
  }[] = [];
  _categories.push({
    key: 0,
    name: "Uncategorized",
    isSystemCategory: true,
  });
  for (const category of categories) {
    _categories.push({
      key: category.categoryKey,
      name: category.name,
      isSystemCategory: category.isSystemCategory,
    });
    if (category.childCategory) {
      for (const childCategory of category.childCategory) {
        _categories.push({
          key: childCategory.categoryKey,
          name: childCategory.name,
          isSystemCategory: childCategory.isSystemCategory,
        });
      }
    }
  }
  return _categories;
};

export const categoryWithChildren = (category: Category): Category[] => [
  category,
  ...(category.childCategory ?? []),
];

export const getSelectableCategoriesForGroup = (category: Category): Category[] =>
  category.isSystemCategory ? category.childCategory ?? [] : categoryWithChildren(category);

export const getSelectableCategories = (categories: Category[]): Category[] =>
  categories.flatMap(getSelectableCategoriesForGroup);

/**
 * A category by its key, main categories included. A transaction can sit on a
 * built-in main category (chosen on the phone, by a rule or an import), which
 * `getSelectableCategories` leaves out: use that list for what can be chosen,
 * and this for what already is.
 */
export const findCategory = (
  categories: Category[],
  categoryKey: number | string | null | undefined,
): Category | undefined =>
  categories
    .flatMap(categoryWithChildren)
    .find((category) => String(category.categoryKey) === String(categoryKey));

/**
 * The categories a budget can hold: subcategories only. A group's budget
 * figures are the sum of its subcategories', so the API refuses a group.
 */
export const getBudgetableCategories = (categories: Category[]): Category[] =>
  categories.flatMap((category) => category.childCategory ?? []);

/**
 * Whether rows in `category` count as spending in reports, budgets and the
 * home cash flow: its own "Counts as spending" flag and its parent's must both
 * be on. A missing flag (an older payload) reads as on.
 */
export function countsAsSpending(
  category: { countsAsSpending?: boolean } | null | undefined,
  parent?: { countsAsSpending?: boolean } | null,
): boolean {
  return (
    category?.countsAsSpending !== false && parent?.countsAsSpending !== false
  );
}

type IncomeTreeCandidate = { isSystemCategory?: boolean; name?: string };

/**
 * Whether `category` is the built-in Income category or sits under it. Income
 * always counts in the cash flow (the API ignores the "Counts as spending"
 * flag there), so it has no switch.
 */
export function isIncomeCategory(
  category: IncomeTreeCandidate | null | undefined,
  parent?: IncomeTreeCandidate | null,
): boolean {
  const isIncomeRoot = (candidate: IncomeTreeCandidate | null | undefined) =>
    candidate?.isSystemCategory === true && candidate.name === "INCOME";
  return isIncomeRoot(category) || isIncomeRoot(parent);
}

export const getCategoryTranslationKey = (category: Category["name"]) => {
  return `categories.${category
    .replaceAll(", ", "-")
    .replaceAll(" ", "-")
    .replaceAll("_", "-")
    .replaceAll("&", "and")
    .toLowerCase()}`;
};

/**
 * Resolves a category's localized display name from a raw name, the shape
 * report endpoints hand back (the DB `name` column, e.g. the system-category
 * enum key `CAFE_RESTAURANTS_BARS` rather than "Cafe, Restaurants & Bars").
 *
 * Mirrors `CategorySelect`'s `t(getCategoryTranslationKey(name))` path so
 * report charts show the same names as the category picker/budget pages
 * instead of inventing a second mapping. `t.has` guards a
 * user-defined category name (never a translation key) so it passes through
 * unchanged rather than rendering a missing-message fallback.
 *
 * A person's own category can be called like a built-in one ("Food"). Pass
 * `isSystemCategory` where the answer has it: false keeps the name as written.
 * An older API sends none, and the name alone decides.
 */
export function getCategoryDisplayName(
  t: { has: (key: string) => boolean; (key: string): string },
  name: string,
  isSystemCategory?: boolean | null,
): string {
  if (isSystemCategory === false) return name;
  const key = getCategoryTranslationKey(name);
  return t.has(key) ? t(key) : name;
}

/**
 * A category's name as the reader sees it: a built-in one in their language, a
 * person's own exactly as they wrote it.
 */
export const getCategoryLabel = (
  t: (key: string) => string,
  category: Pick<Category, "isSystemCategory" | "name">,
): string =>
  category.isSystemCategory
    ? t(getCategoryTranslationKey(category.name))
    : category.name;

/**
 * Small, hand-maintained list of common real-world search terms that share no
 * character sequence with a category's raw name or translated label, so
 * cmdk's fuzzy `command-score` matcher can never surface them on its own.
 *
 * Keyed by the category's raw (untranslated) `name` as stored on the row —
 * e.g. `"STREAMING_SERVICES"`, not the localized label shown to the user.
 * Keep this a lookup table, not a fuzzy-search rewrite: add an entry only
 * when a real user search term has no character overlap with the category's
 * name or label.
 */
const CATEGORY_SEARCH_SYNONYMS: Record<string, string[]> = {
  // "Streaming Services" / "STREAMING_SERVICES" contain no "Subscription".
  STREAMING_SERVICES: ["Subscription", "Subscriptions"],
  // "SALARY" is the only selectable category under the (non-selectable)
  // "INCOME" parent, so a user searching "Income" needs an explicit alias.
  SALARY: ["Income"],
  // "Vehicle Maintenance"/"Vehicle Insurance" contain no "Car", the far more
  // common everyday term for either.
  VEHICLE_MAINTENANCE: ["Car"],
  VEHICLE_INSURANCE: ["Car"],
  // "Gym & Sports" contains no "Fitness".
  GYM_AND_SPORTS: ["Fitness"],
};

/**
 * Builds the full set of cmdk search keywords for a category item: the raw
 * name (kept so existing coincidental matches don't regress), the
 * translated/localized label actually shown to the user, and any
 * hand-written synonyms for that category name.
 */
export const getCategorySearchKeywords = (
  categoryName: Category["name"],
  translatedLabel: string,
): string[] => {
  const keywords = new Set<string>([categoryName, translatedLabel]);
  for (const synonym of CATEGORY_SEARCH_SYNONYMS[categoryName] ?? []) {
    keywords.add(synonym);
  }
  return Array.from(keywords);
};
