import { fireEvent, render } from '@testing-library/react-native'
import { AccessibilityInfo, Dimensions, Platform } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { OptionSheet } from './sheet'

const options = Array.from({ length: 9 }, (_, index) => ({ value: index, label: `Choice ${index}` }))

async function setup(props: Partial<React.ComponentProps<typeof OptionSheet<number>>> = {}) {
  const i18n = await initMobileI18n('en')
  const onSelect = jest.fn()
  const sheet = (visible: boolean) => <I18nextProvider i18n={i18n}><OptionSheet onClose={jest.fn()} onSelect={onSelect} options={options} searchable title="Colour" value={3} visible={visible} {...props} /></I18nextProvider>
  const view = await render(sheet(true))
  return { view, onSelect, show: (visible: boolean) => view.rerender(sheet(visible)) }
}

describe('a searchable option sheet', () => {
  beforeEach(() => jest.clearAllMocks())

  it('narrows the options by label and by their other words, and chooses one', async () => {
    const { view, onSelect } = await setup({ options: [...options, { value: 20, label: 'Azul', keywords: ['Blue'] }] })
    await fireEvent.changeText(view.getByLabelText('Search Colour'), 'choice 7')
    expect(view.getAllByRole('radio').map((row) => row.props.accessibilityLabel)).toEqual(['Choice 7'])
    await fireEvent.changeText(view.getByLabelText('Search Colour'), 'blue')
    await fireEvent.press(view.getByRole('radio', { name: 'Azul' }))
    expect(onSelect).toHaveBeenCalledWith(20)
  })

  it('says when nothing matches', async () => {
    const { view } = await setup()
    await fireEvent.changeText(view.getByLabelText('Search Colour'), 'xyz')
    expect(view.queryAllByRole('radio')).toEqual([])
    expect(view.getByText('No results found')).toBeOnTheScreen()
  })

  it('reads out that nothing matches, once, on iOS, where the line is no live region', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const type = async (view: Awaited<ReturnType<typeof setup>>['view'], ...typed: string[]) => {
      for (const text of typed) await fireEvent.changeText(view.getByLabelText('Search Colour'), text)
    }
    try {
      const { view } = await setup()
      expect(announce).not.toHaveBeenCalled()
      await type(view, 'x', 'xy', 'xyz')
      expect(announce.mock.calls).toEqual([['No results found']])
      await type(view, 'choice', 'choice x')
      expect(announce).toHaveBeenCalledTimes(2)
      jest.replaceProperty(Platform, 'OS', 'android')
      await type(view, '', 'x')
      expect(announce).toHaveBeenCalledTimes(2)
    } finally {
      jest.restoreAllMocks()
    }
  })

  it('says nothing about results in an empty sheet that has no search', async () => {
    const { view } = await setup({ groups: [], searchable: false })
    expect(view.queryByText('No results found')).toBeNull()
  })

  it('opens again on the whole list', async () => {
    const { view, show } = await setup()
    await fireEvent.changeText(view.getByLabelText('Search Colour'), 'choice 7')
    await show(false)
    await show(true)
    expect(view.getAllByRole('radio')).toHaveLength(options.length)
    expect(view.getByLabelText('Search Colour').props.value).toBe('')
  })

  it('has no search for a short list, or where nobody asked for one', async () => {
    expect((await setup({ options: options.slice(0, 8) })).view.queryByLabelText('Search Colour')).toBeNull()
    expect((await setup({ searchable: false })).view.queryByLabelText('Search Colour')).toBeNull()
  })
})

describe("an option's text", () => {
  // Two ways to read a quantity, as long in French that one line ends before they differ (#2730).
  const signs = ['Déduire du signe de la quantité', 'Déduire du signe du montant']
  const window = Dimensions.get('window')
  afterEach(() => { Dimensions.set({ window } as never) })

  it.each([[1, 1], [0.9, 1], [1.353, undefined], [3.571, undefined]])('at %s times the normal size takes %s line(s), and all it needs where there is no number', async (fontScale, lines) => {
    Dimensions.set({ window: { ...window, fontScale } } as never)
    const { view } = await setup({ options: signs.map((label, value) => ({ label, value })), searchable: false, value: 0 })
    for (const label of signs) expect(view.getByText(label).props.numberOfLines).toBe(lines)
  })
})
