import { fireEvent, render } from '@testing-library/react-native'
import type { ComponentProps } from 'react'
import { AccessibilityInfo, Alert, Text } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { RulesScreen } from './rules-screen'
import type { RuleListItem } from './rules-view-model'

const rule = (overrides: Partial<RuleListItem> = {}): RuleListItem => ({
  id: 4,
  name: 'Netflix',
  active: true,
  position: 0,
  summary: 'Description contains NETFLIX, set category Entertainment',
  editable: true,
  stopProcessing: false,
  ...overrides,
})

const renderScreen = async (props: Partial<ComponentProps<typeof RulesScreen>> = {}) => {
  const i18n = await initMobileI18n('en')
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <RulesScreen
        onApplyAll={jest.fn()}
        onBack={jest.fn()}
        onCreate={jest.fn()}
        onMove={jest.fn()}
        onDelete={jest.fn()}
        onOpenRule={jest.fn()}
        onRetry={jest.fn()}
        onToggleActive={jest.fn()}
        state={{ status: 'loaded', rules: [rule()] }}
        {...props}
      />
    </I18nextProvider>,
  )
  return view
}

describe('RulesScreen', () => {
  beforeEach(() => jest.restoreAllMocks())

  it('lists the rules in run order with their summary, and toggles one', async () => {
    const toggle = jest.fn()
    const view = await renderScreen({
      onToggleActive: toggle,
      state: {
        status: 'loaded',
        rules: [rule(), rule({ id: 5, name: 'Coffee', position: 1, active: false, summary: 'Merchant is Corner shop, set category Food' })],
      },
    })

    expect(view.getByText('Netflix')).toBeOnTheScreen()
    expect(view.getByText('Description contains NETFLIX, set category Entertainment')).toBeOnTheScreen()
    expect(view.getByText('Coffee')).toBeOnTheScreen()
    // Inactive is said in words, not only by the switch's position.
    expect(view.getByText('Off')).toBeOnTheScreen()

    await fireEvent(view.getByRole('switch', { name: 'Coffee, active' }), 'valueChange', true)
    expect(toggle.mock.calls).toEqual([[5, true]])
  })

  it('opens an editable rule and says where a rule with a part it does not know is edited', async () => {
    const open = jest.fn()
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const view = await renderScreen({
      onOpenRule: open,
      state: { status: 'loaded', rules: [rule(), rule({ id: 6, name: 'Weekdays', editable: false, summary: "a condition this app doesn't show, hide" })] },
    })

    await fireEvent.press(view.getByRole('button', { name: 'Netflix, Description contains NETFLIX, set category Entertainment' }))
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }))

    await fireEvent.press(view.getByRole('button', { name: "Weekdays, a condition this app doesn't show, hide, Edit on web" }))
    expect(open).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith("This rule can't be edited here", "It uses something this version of the app doesn't know yet. Update the app, or edit the rule in the web app.")
    expect(view.getByText('Edit on web')).toBeOnTheScreen()
  })

  it('deletes only after the confirmation', async () => {
    const remove = jest.fn()
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.()
    })
    const view = await renderScreen({ onDelete: remove })

    await fireEvent.press(view.getByRole('button', { name: 'Actions for Netflix' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Delete' }))

    expect(alert).toHaveBeenCalledWith('Delete "Netflix"?', 'The rule stops running. Transactions it already changed stay as they are.', expect.any(Array))
    expect(remove).toHaveBeenCalledWith(4)
  })

  const three = { status: 'loaded' as const, rules: [rule({ id: 1, name: 'Netflix' }), rule({ id: 2, name: 'Coffee' }), rule({ id: 3, name: 'Net salary' })] }
  const menuOf = async (view: Awaited<ReturnType<typeof renderScreen>>, name: string) => {
    await fireEvent.press(view.getByRole('button', { name: `Actions for ${name}` }))
    return view.getAllByRole('menuitem').map((item) => item.props.accessibilityLabel as string)
  }

  it('moves a rule up or down from its menu, and offers no move past the ends', async () => {
    const move = jest.fn()
    const view = await renderScreen({ onMove: move, state: three })
    expect(await menuOf(view, 'Netflix')).toEqual(['Edit', 'Move down', 'Delete'])
    await fireEvent.press(view.getByRole('menuitem', { name: 'Move down' }))
    expect(await menuOf(view, 'Coffee')).toEqual(['Edit', 'Move up', 'Move down', 'Delete'])
    await fireEvent.press(view.getByRole('menuitem', { name: 'Move up' }))
    expect(await menuOf(view, 'Net salary')).toEqual(['Edit', 'Move up', 'Delete'])
    expect(move.mock.calls.map(([moved, direction]) => [moved.id, direction])).toEqual([[1, 'down'], [2, 'up']])
  })

  it('searches by name, keeps each rule\'s place and offers no reordering meanwhile', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const view = await renderScreen({ state: three })
    expect(view.getByText("Rules run from top to bottom. Use a rule's menu to change the order.")).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Search rules'), 'net')
    expect(view.queryByText('Coffee')).toBeNull()
    expect(view.getByText('3')).toBeOnTheScreen()
    expect(view.getByText('Clear the search to change the order.')).toBeOnTheScreen()
    expect(await menuOf(view, 'Net salary')).toEqual(['Edit', 'Delete'])
    await fireEvent.changeText(view.getByLabelText('Search rules'), 'rent')
    expect(view.getByText('No rules match the search.')).toBeOnTheScreen()
    // iOS has no live regions.
    expect(announce.mock.calls).toEqual([['No rules match the search.']])
  })

  it('shows a long name in full: the names are what tells the rules apart', async () => {
    const name = 'Supermarket and grocery payments on the shared household card abroad'
    const view = await renderScreen({ state: { status: 'loaded', rules: [rule({ name })] } })
    expect(view.getByText(name).props.numberOfLines).toBeUndefined()
  })

  it('creates a rule from the page, also from an empty list', async () => {
    const create = jest.fn()
    const view = await renderScreen({ onCreate: create, state: { status: 'loaded', rules: [] } })
    expect(view.getByText('No rules yet. Create one to categorize, rename or tag transactions automatically.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Create rule' }))
    expect(create).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('button', { name: 'Apply to existing transactions' })).toBeNull()
  })

  it('offers applying them all while some rule is on', async () => {
    const apply = jest.fn()
    const view = await renderScreen({ onApplyAll: apply })
    await fireEvent.press(view.getByRole('button', { name: 'Apply to existing transactions' }))
    expect(apply).toHaveBeenCalledTimes(1)
    const off = await renderScreen({ state: { status: 'loaded', rules: [rule({ active: false })] } })
    expect(off.queryByTestId('rules-apply-all')).toBeNull()
  })

  it('names the limit once the household has every rule it can have, and offers no more', async () => {
    const create = jest.fn()
    const full = Array.from({ length: 200 }, (_, index) => rule({ id: index + 1, name: `Rule ${index + 1}` }))
    const view = await renderScreen({ offer: (atLimit) => <Text>{atLimit ? 'Presets' : 'Ready-made rules'}</Text>, onCreate: create, state: { status: 'loaded', rules: full } })
    expect(view.getByText('A household can have up to 200 rules. Delete one to add another.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Create rule' })).toBeDisabled()
    expect(view.getByText('Presets')).toBeOnTheScreen()
    expect(view.queryByText('Ready-made rules')).toBeNull()
  })

  it('shows someone who can only view the rules and nothing to change', async () => {
    const view = await renderScreen({ offer: (atLimit) => <Text>{atLimit ? 'Presets' : 'Ready-made rules'}</Text>, readOnly: true, state: { ...three, rules: [...three.rules, rule({ id: 4, name: 'Old', active: false })] } })
    expect(view.getByText('Coffee')).toBeOnTheScreen()
    expect(view.getByText('Off')).toBeOnTheScreen()
    expect(view.getByLabelText('Search rules')).toBeOnTheScreen()
    expect(view.queryByRole('switch')).toBeNull()
    expect(view.queryByRole('button', { name: /Create rule|Actions for|Apply to|Netflix/ })).toBeNull()
    expect(view.queryByText('Ready-made rules')).toBeNull()
    expect(view.queryByText(/change the order/)).toBeNull()

    const empty = await renderScreen({ readOnly: true, state: { status: 'loaded', rules: [] } })
    expect(empty.getByText('No rules yet.')).toBeOnTheScreen()
  })

  it('shows the loading and failure states', async () => {
    const loading = await renderScreen({ state: { status: 'loading' } })
    expect(loading.getByRole('progressbar', { name: 'Loading rules' })).toBeOnTheScreen()

    const failed = await renderScreen({ state: { status: 'error' } })
    expect(failed.getByText('Could not load rules')).toBeOnTheScreen()
    expect(failed.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  })
})
