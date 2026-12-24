import { mapCategoryMarks } from './report-filter-options'

const category = (categoryKey: number, icon: string | null) => ({ categoryKey, name: `Category ${categoryKey}`, icon, bgColor: '#ffffff', textColor: '#000000', isSystemCategory: false })

describe('mapCategoryMarks', () => {
  it("gives a subcategory without an icon its parent's", () => {
    const marks = mapCategoryMarks({ categories: [{ ...category(1, 'car'), childCategory: [category(2, null), category(3, 'fuel')] }] })
    expect(marks.get('1')?.name).toBe('car')
    expect(marks.get('2')?.name).toBe('car')
    expect(marks.get('3')?.name).toBe('fuel')
    expect(marks.get('-1')).toBeUndefined()
  })
})
