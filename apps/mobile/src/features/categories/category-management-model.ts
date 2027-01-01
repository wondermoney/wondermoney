import { type CategoriesResponse, type CategoryCreateWrite, type CategoryDto, type CategoryEditWrite, isIncomeCategory } from './categories-contract'

/**
 * `parentCountsAsSpending`: false when the category sits under a main category that does not count.
 * `alwaysCounts`: it is the built-in Income category or under it, so it has no switch.
 */
export type VisibleCategory = Readonly<CategoryDto & { root: boolean; parentCountsAsSpending: boolean; alwaysCounts: boolean }>

function flattenCategories(response: CategoriesResponse): VisibleCategory[] {
  return response.categories.flatMap((root) => [
    { ...root, root: true, parentCountsAsSpending: true, alwaysCounts: isIncomeCategory(root) },
    ...root.childCategory.map((child) => ({ ...child, root: false, parentCountsAsSpending: root.countsAsSpending !== false, alwaysCounts: isIncomeCategory(child, root) })),
  ])
}

export function findVisibleCategory(response: CategoriesResponse, categoryId: number): VisibleCategory | null {
  return flattenCategories(response).find(({ categoryKey }) => categoryKey === categoryId) ?? null
}

export function categoryIds(response: CategoriesResponse): number[] {
  return flattenCategories(response).map(({ categoryKey }) => categoryKey)
}

/** Whether there is a category with this name that is not one of `known`. */
export function hasNewCategoryNamed(response: CategoriesResponse, name: string, known: readonly number[]): boolean {
  return flattenCategories(response).some((category) => category.name === name && !known.includes(category.categoryKey))
}

export function isVisibleRoot(response: CategoriesResponse, categoryId: number): boolean {
  return response.categories.some(({ categoryKey }) => categoryKey === categoryId)
}

export function duplicateWarnings(
  response: CategoriesResponse,
  value: Pick<CategoryCreateWrite, 'name' | 'color'>,
  excludeId?: number,
): Readonly<{ name: boolean; color: boolean }> {
  const candidates = flattenCategories(response).filter(({ categoryKey }) => categoryKey !== excludeId)
  const normalizedName = value.name.trim().toLocaleLowerCase()
  return {
    name: candidates.some((category) => category.name.trim().toLocaleLowerCase() === normalizedName),
    color: candidates.some((category) => category.bgColor.toUpperCase() === value.color),
  }
}

/**
 * Whether `payload` may be sent for `category`. A household's own category takes every field; a
 * built-in (system) one is shared by every household, so only "counts as spending" can be set on
 * it, and the server keeps that choice for this household only.
 */
export function isEditAllowed(category: Pick<CategoryDto, 'isSystemCategory'>, payload: CategoryEditWrite): boolean {
  return !category.isSystemCategory || Object.keys(payload).every((field) => field === 'countsAsSpending')
}

export type CategoryReconciliation = 'create-neutral' | 'edit-applied' | 'edit-not-applied' | 'edit-not-found'

export function reconcileCategoryWrite(
  response: CategoriesResponse,
  gate: Readonly<{ type: 'create'; payload: CategoryCreateWrite } | { type: 'edit'; categoryId: number; payload: CategoryEditWrite }>,
): CategoryReconciliation {
  // Names and colors are not unique, so a matching POST result cannot prove that the request committed.
  if (gate.type === 'create') return 'create-neutral'
  const current = findVisibleCategory(response, gate.categoryId)
  if (!current || !isEditAllowed(current, gate.payload)) return 'edit-not-found'
  const matches = (gate.payload.name === undefined || current.name === gate.payload.name)
    && (gate.payload.color === undefined || current.bgColor.toUpperCase() === gate.payload.color)
    && (gate.payload.icon === undefined || current.icon === gate.payload.icon)
    && (gate.payload.countsAsSpending === undefined || (current.countsAsSpending !== false) === gate.payload.countsAsSpending)
  return matches ? 'edit-applied' : 'edit-not-applied'
}
