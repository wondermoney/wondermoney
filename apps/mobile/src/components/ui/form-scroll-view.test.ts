import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const SRC = resolve(__dirname, '../..')

/** Components that hold a text field themselves. */
const FIELD = /<(TextInput|BoxedInput|TextField|FormTextRow|AmountEntry|SearchField|PasswordField|ReportMultiSelectPicker)\b/
/** Scrolling that knows nothing of the keyboard. */
const PLAIN_SCROLL = /<ScrollView\b/g
const PLAIN_LIST = /<(FlatList|SectionList)\b/

/** Plain scroll views beside a field, not around one: a loading or not-found page, a list of choices, a screen whose fields are in a `Sheet`. */
const AROUND_NO_FIELD: Readonly<Record<string, number>> = {
  'features/accounts/account-edit-screen.tsx': 1,
  'features/accounts/offline-account-create-screen.tsx': 1,
  // The consent page, and the chat above a field that moves up with the keyboard.
  'features/assistant/assistant-screen.tsx': 2,
  'features/budgets/budget-create-screen.tsx': 1,
  'features/expense-groups/expense-group-detail-screen.tsx': 1,
  'features/goals/goal-detail-screen.tsx': 1,
  'features/recurring/recurring-screen.tsx': 2,
  'features/reports/report-multi-select-picker.tsx': 1,
  'features/transactions/transactions-screen.tsx': 1,
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : []
  })
}

describe('screens with text fields', () => {
  // Edge-to-edge Android doesn't resize the window for the keyboard, so in a plain ScrollView or
  // list the field being edited stays behind it, and the first tap on a button only closes it.
  it('scroll the field being edited above the keyboard', () => {
    const plain = Object.fromEntries(
      sources(join(SRC, 'features')).flatMap((path) => {
        const code = readFileSync(path, 'utf8')
        const count = FIELD.test(code) ? (code.match(PLAIN_SCROLL)?.length ?? 0) : 0
        return count > 0 ? [[relative(SRC, path), count]] : []
      }),
    )
    expect(plain).toEqual(AROUND_NO_FIELD)
  })

  it('give a list with fields in its rows the same scroll view', () => {
    const plain = sources(join(SRC, 'features')).filter((path) => {
      const code = readFileSync(path, 'utf8')
      return FIELD.test(code) && PLAIN_LIST.test(code) && !code.includes('renderScrollComponent={renderFormScrollView}')
    })
    expect(plain).toEqual([])
  })
})
