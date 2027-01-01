import { fireEvent, render } from '@testing-library/react-native'
import { StyleSheet, View } from 'react-native'

import { AuthLayout } from '@/features/auth/auth-form-styles'

import { Button } from './button'
import { FormRow, FormSwitchRow, FormTextRow } from './form-row'
import { Section, SectionHeading } from './section'
import { OptionSheet, type SheetOption } from './sheet'
import { Text } from './text'
import { longestWordWidth, type TextRole } from './text-width'

let mockFontScale = 1
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 402, height: 874, scale: 3, fontScale: mockFontScale }),
}))

const LARGEST = 3.571
/** A phone's width less the page's edges. */
const PAGE = 370

beforeEach(() => { mockFontScale = LARGEST })

type Drawn = { props: { style?: unknown; numberOfLines?: number } }
const styleOf = (node: Drawn) => StyleSheet.flatten(node.props.style as never) as Record<string, number | string | undefined>
const sizeOf = (node: Drawn) => Number(styleOf(node).fontSize)
/** The width the longest word is drawn at. */
const wordIn = (node: Drawn, text: string, role: TextRole, normal: number) => longestWordWidth(text, role, sizeOf(node) / normal * LARGEST)
const line = (text: string, width: number) => ({ text, width, x: 0, y: 0, height: 20, ascender: 0, descender: 0, capHeight: 0, xHeight: 0 })

describe('words with larger text', () => {
  it('stay whole in a section heading, also one written as plain text', async () => {
    const view = await render(<><Section title="Bankanbindungen">{null}</Section><Text variant="heading">Bankverbindungen</Text><SectionHeading title="Wiederherstellungscodes" /></>)
    expect(wordIn(view.getByText('Bankanbindungen'), 'Bankanbindungen', 'section', 18)).toBeLessThanOrEqual(PAGE)
    expect(wordIn(view.getByText('Bankverbindungen'), 'Bankverbindungen', 'heading', 18)).toBeLessThanOrEqual(PAGE)
    expect(wordIn(view.getByText('Wiederherstellungscodes'), 'Wiederherstellungscodes', 'metaStrong', 14)).toBeLessThanOrEqual(PAGE)
  })

  // The widest words of the German, French and Portuguese menus, and two that fit.
  const OPTIONS: readonly SheetOption<number>[] = ['Portfolioeinstellungen', 'Benachrichtigungen', 'Intervalle personnalisé', 'Carteira de criptomoedas', 'Als geprüft markieren', 'Löschen'].map((label, value) => ({ label, value }))
  const openSheet = (options: readonly SheetOption<number>[], props: Partial<React.ComponentProps<typeof OptionSheet<number>>> = {}) =>
    render(<OptionSheet onClose={jest.fn()} onSelect={jest.fn()} options={options} title="Mehr" visible {...props} />)

  it('stay whole in the options of a menu, which take the lines they need', async () => {
    const view = await openSheet(OPTIONS, { mode: 'menu' })
    for (const { label } of OPTIONS) {
      const text = view.getByText(label)
      expect(text.props.numberOfLines).toBeUndefined()
      expect(wordIn(text, label, 'body', 14)).toBeLessThanOrEqual(PAGE)
    }
    for (const label of ['Als geprüft markieren', 'Löschen']) expect(sizeOf(view.getByText(label))).toBe(14)
  })

  it('stay whole beside the mark and the check of an option', async () => {
    const view = await openSheet(OPTIONS.map((option) => ({ ...option, leading: <View testID={`mark-${option.value}`} /> })), { value: 0 })
    const room = PAGE - (24 + 12)
    expect(wordIn(view.getByText('Benachrichtigungen'), 'Benachrichtigungen', 'body', 14)).toBeLessThanOrEqual(room)
    expect(wordIn(view.getByText('Portfolioeinstellungen'), 'Portfolioeinstellungen', 'bodyStrong', 14)).toBeLessThanOrEqual(room - (16 + 12))
    // However many lines the label takes, the mark and the check stay in the middle of a row that can be tapped.
    const row = styleOf(view.getByRole('radio', { name: 'Portfolioeinstellungen' }))
    expect(row).toMatchObject({ alignItems: 'center', flexDirection: 'row', minHeight: 52 })
    expect(row.height).toBeUndefined()
  })

  it('leave the options of a menu as they are at the normal size', async () => {
    mockFontScale = 1
    const view = await openSheet(OPTIONS, { mode: 'menu' })
    for (const { label } of OPTIONS) {
      expect(sizeOf(view.getByText(label))).toBe(14)
      expect(view.getByText(label).props.numberOfLines).toBe(1)
    }
  })

  it('stay whole in the sign-in title', async () => {
    const view = await render(<AuthLayout title="Welcome back">{null}</AuthLayout>)
    expect(wordIn(view.getByText('Welcome back'), 'Welcome back', 'welcome', 24)).toBeLessThanOrEqual(PAGE)
  })

  it('give a form label the whole line before it gets smaller', async () => {
    const view = await render(
      <>
        <FormTextRow label="Amount per occurrence" value="1" />
        <FormRow label="Kategorie" onPress={jest.fn()} value="Essen" />
        <FormRow label="Wiederherstellungscode" onPress={jest.fn()} value="Essen" />
        <FormRow label="Name" onPress={jest.fn()} value="Essen" />
      </>,
    )
    for (const label of ['Amount per occurrence', 'Kategorie']) {
      expect(styleOf(view.getByText(label))).toMatchObject({ fontSize: 14, maxWidth: '100%' })
    }
    const long = view.getByText('Wiederherstellungscode')
    expect(styleOf(long).maxWidth).toBe('100%')
    expect(wordIn(long, 'Wiederherstellungscode', 'body', 14)).toBeLessThanOrEqual(336)
    // A short one leaves room for its value.
    expect(styleOf(view.getByText('Name'))).toMatchObject({ fontSize: 14, maxWidth: '66%' })
  })

  it('stay whole beside a switch', async () => {
    const view = await render(<FormSwitchRow label="Benachrichtigungen" onValueChange={jest.fn()} value />)
    expect(wordIn(view.getByText('Benachrichtigungen'), 'Benachrichtigungen', 'body', 14)).toBeLessThanOrEqual(336 - 67)
  })

  // The button beside a budget's mark is narrower than the page, which only shows once it is drawn.
  it('get smaller in a button that broke one, without cutting it or lowering the button', async () => {
    const view = await render(<Button icon="plus" label="Kategorie hinzufügen" onPress={jest.fn()} />)
    const label = () => view.getByText('Kategorie hinzufügen')
    expect(sizeOf(label())).toBe(14)
    await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('Kategorie ', 240), line('hinzufüge', 250), line('n', 30)] } })
    expect(wordIn(label(), 'hinzufügen', 'action', 14)).toBeLessThanOrEqual(250)
    expect(sizeOf(label()) * LARGEST).toBeGreaterThanOrEqual(14)
    expect(label().props.numberOfLines).toBeUndefined()
    expect(styleOf(view.getByRole('button')).minHeight).toBe(44)
    // Whole now, so it stays as it is.
    const size = sizeOf(label())
    await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('Kategorie ', 200), line('hinzufügen', 245)] } })
    expect(sizeOf(label())).toBe(size)
  })

  // The spinner took the room of a word that only just fitted, and the label stayed small once it was gone.
  it('are as large as before once a button has loaded', async () => {
    const button = (loading: boolean) => <Button label="Aktualisieren" loading={loading} onPress={() => undefined} />
    const view = await render(button(false))
    const label = () => view.getByText('Aktualisieren')
    const before = sizeOf(label())
    await view.rerender(button(true))
    await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('Aktualisiere', 290), line('n', 30)] } })
    expect(sizeOf(label())).toBeLessThan(before)
    await view.rerender(button(false))
    expect(sizeOf(label())).toBe(before)
  })

  // Bold text on Android draws letters wider than the estimate, which then says the word fits.
  it('get a step smaller each time one is reported broken, whatever the estimate says', async () => {
    const view = await render(<Button label="Aktualisieren" onPress={() => undefined} />)
    const label = () => view.getByText('Aktualisieren')
    let size = sizeOf(label())
    for (let times = 0; times < 3; times += 1) {
      await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('Aktualisiere', 360), line('n', 30)] } })
      expect(sizeOf(label())).toBeLessThan(size)
      size = sizeOf(label())
    }
    for (let times = 0; times < 60; times += 1) {
      await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('Aktualisiere', 360), line('n', 30)] } })
    }
    expect(sizeOf(label()) * LARGEST).toBeCloseTo(14)
  })

  it('leave a text alone that only breaks between words or after a hyphen', async () => {
    const view = await render(<Button label="E-Mail-Adresse ändern" onPress={jest.fn()} />)
    const label = () => view.getByText('E-Mail-Adresse ändern')
    await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('E-Mail-', 150), line('Adresse ', 180), line('ändern', 160)] } })
    expect(sizeOf(label())).toBe(14)
  })

  it('are never smaller than at the normal size', async () => {
    const view = await render(<Button label="Bestätigungslink" onPress={jest.fn()} />)
    const label = () => view.getByText('Bestätigungslink')
    let size: number
    do {
      size = sizeOf(label())
      await fireEvent(label(), 'textLayout', { nativeEvent: { lines: [line('Bes', 40), line('tätigungslink', 40)] } })
    } while (sizeOf(label()) < size)
    expect(size * LARGEST).toBeCloseTo(14)
  })

  it('change nothing at the normal size', async () => {
    mockFontScale = 1
    const view = await render(
      <>
        <Section title="Bankanbindungen">{null}</Section>
        <SectionHeading title="Wiederherstellungscodes" />
        <FormRow label="Wiederherstellungscode" onPress={jest.fn()} value="Essen" />
        <FormSwitchRow label="Benachrichtigungen" onValueChange={jest.fn()} value />
        <Button label="Kategorie hinzufügen" onPress={jest.fn()} />
      </>,
    )
    for (const [text, size] of [['Bankanbindungen', 18], ['Wiederherstellungscodes', 14], ['Wiederherstellungscode', 14], ['Benachrichtigungen', 14], ['Kategorie hinzufügen', 14]] as const) {
      const node = view.getByText(text)
      expect(sizeOf(node)).toBe(size)
      expect(node.props.onTextLayout).toBeUndefined()
    }
    expect(styleOf(view.getByText('Wiederherstellungscode')).maxWidth).toBe('66%')
  })
})
