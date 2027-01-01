import type { CategoryViewModel } from '@/features/categories/categories-view-model'

export type CategoryFilterOption = Readonly<{
  id: number
  /** What choosing it sends: itself, and for a main category its subcategories too. */
  ids: readonly number[]
  label: string
}>

/** Every main category followed by its subcategories, each named under its parent. */
export const categoryFilterOptions = (
  categories: readonly (Pick<CategoryViewModel, 'id' | 'name'> & Readonly<{ children: readonly Pick<CategoryViewModel, 'id' | 'name'>[] }>)[],
): readonly CategoryFilterOption[] => categories.flatMap((category) => [
  { id: category.id, ids: [category.id, ...category.children.map((child) => child.id)], label: category.name },
  ...category.children.map((child) => ({ id: child.id, ids: [child.id], label: `${category.name} › ${child.name}` })),
])

/**
 * The category keys to filter by once the choice goes from `current` to `next`. A main category
 * brings its subcategories and takes them away with it. Taking one subcategory away leaves the
 * others, but no longer the whole main category.
 */
export function changeCategoryFilter(options: readonly CategoryFilterOption[], current: readonly number[], next: readonly number[]): readonly number[] {
  const idsOf = (id: number) => options.find((option) => option.id === id)?.ids ?? [id]
  const result = new Set(current)
  for (const id of current.filter((value) => !next.includes(value))) {
    for (const covered of idsOf(id)) result.delete(covered)
    for (const option of options) if (option.ids.includes(id)) result.delete(option.id)
  }
  for (const id of next.filter((value) => !current.includes(value))) {
    for (const covered of idsOf(id)) result.add(covered)
  }
  return [...result]
}

/** The names of what is chosen: a main category stands for its subcategories once they all are. */
export function chosenCategoryLabels(options: readonly CategoryFilterOption[], chosen: readonly number[]): readonly string[] {
  const picked = options.filter((option) => chosen.includes(option.id))
  return picked
    .filter((option) => !picked.some((other) => other.id !== option.id && other.ids.includes(option.id) && other.ids.every((id) => chosen.includes(id))))
    .map((option) => option.label)
}
