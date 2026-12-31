import { categoryFilterOptions, changeCategoryFilter, chosenCategoryLabels } from './transaction-filter-options'

const options = categoryFilterOptions([
  { id: 1, name: 'Food', children: [{ id: 2, name: 'Groceries' }, { id: 3, name: 'Restaurants' }] },
  { id: 4, name: 'Transport', children: [] },
])

describe('category filter', () => {
  it('names a subcategory under its main one', () => {
    expect(options.map(({ label }) => label)).toEqual(['Food', 'Food › Groceries', 'Food › Restaurants', 'Transport'])
  })

  it('takes a main category with its subcategories, beside others', () => {
    expect(changeCategoryFilter(options, [], [1])).toEqual([1, 2, 3])
    expect(changeCategoryFilter(options, [4], [4, 1])).toEqual([4, 1, 2, 3])
    expect(changeCategoryFilter(options, [2], [2, 1])).toEqual([2, 1, 3])
  })

  it('leaves the other subcategories when one goes, and all of them when the main one does', () => {
    expect(changeCategoryFilter(options, [1, 2, 3], [1, 3])).toEqual([3])
    expect(changeCategoryFilter(options, [1, 2, 3, 4], [2, 3, 4])).toEqual([4])
    expect(changeCategoryFilter(options, [1, 2, 3], [])).toEqual([])
  })

  it('keeps a key it has no option for', () => {
    expect(changeCategoryFilter(options, [99], [99, 4])).toEqual([99, 4])
  })

  it('names what is chosen, a main category once', () => {
    expect(chosenCategoryLabels(options, [1, 2, 3])).toEqual(['Food'])
    expect(chosenCategoryLabels(options, [2, 4])).toEqual(['Food › Groceries', 'Transport'])
    expect(chosenCategoryLabels(options, [99])).toEqual([])
  })

  it('names each one chosen when a main category comes without all its subcategories', () => {
    expect(chosenCategoryLabels(options, [1, 2])).toEqual(['Food', 'Food › Groceries'])
    expect(chosenCategoryLabels(options, [1])).toEqual(['Food'])
  })
})
