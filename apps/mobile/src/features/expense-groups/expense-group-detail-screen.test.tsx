import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { chooseSwissFranc, serverCurrencies } from '@/test/currency-picker'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import { ExpenseGroupDetailScreen, type ExpenseGroupDetailState } from './expense-group-detail-screen'
import { expenseFixture, groupFixture, settlementFixture } from './test-fixtures'

const mockRead = jest.fn()
const mockWrite = jest.fn()

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const loaded: ExpenseGroupDetailState = {
  status: 'loaded',
  group: groupFixture,
  balances: { expenseGroupKey: 4, currencies: [] },
  balancesFailed: false,
  expenses: [],
  expensesFailed: false,
  settlements: [],
  settlementsFailed: false,
  refreshing: false,
}

async function renderScreen(canWrite: boolean, state = loaded, language = 'en', candidates: readonly { appuserKey: number; name: string }[] = []) {
  const i18n = await initMobileI18n(language)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } } })
  const onLeave = jest.fn()
  const screen = (current: ExpenseGroupDetailState) => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <ExpenseGroupDetailScreen
          canWrite={canWrite}
          candidates={candidates}
          currencies={serverCurrencies}
          onBack={jest.fn()}
          onLeave={onLeave}
          onRefresh={jest.fn()}
          state={current}
        />
      </I18nextProvider>
    </QueryClientProvider>
  )
  const view = await render(screen(state))
  return { view, client, onLeave, refresh: (current: ExpenseGroupDetailState) => view.rerender(screen(current)) }
}

const written = () => mockWrite.mock.calls.map(([endpoint, options]) => ({ method: endpoint.method, path: endpoint.path, body: options.body }))

beforeEach(() => {
  mockRead.mockReset()
  mockWrite.mockReset()
  mockWrite.mockImplementation(async (_endpoint, options: { commit: () => void }) => { options.commit(); return { group: groupFixture } })
})

it('shows how much of a reduced settlement counted on the group balance', async () => {
  const { view } = await renderScreen(true, { ...loaded, settlements: [settlementFixture({ amount: 20, appliedAmount: 12.5, isLinked: true })] })

  expect(view.getByText('Rui to Ana')).toBeOnTheScreen()
  expect(view.getByLabelText('€12.50')).toBeOnTheScreen()
  expect(view.getByText(/Recorded €20\.00/)).toBeOnTheScreen()
})

it.each([[2, false], [0.4, true]])('says everyone is settled up only when they are (owed %d yen, no payments)', async (balance, settled) => {
  const entry = { currencyCode: 'JPY', members: [{ memberKey: 1, balance, paid: 0, share: 0, settlementsPaid: 0, settlementsReceived: 0 }, { memberKey: 2, balance: -0.3, paid: 0, share: 0, settlementsPaid: 0, settlementsReceived: 0 }], payments: [] }
  const { view } = await renderScreen(true, { ...loaded, balances: { expenseGroupKey: 4, currencies: [entry] } } as ExpenseGroupDetailState)

  expect(view.queryAllByText('Everyone is settled up.')).toHaveLength(settled ? 1 : 0)
  expect(view.queryAllByText('Suggested payments')).toHaveLength(settled ? 1 : 0)
})

describe('Add shared expense', () => {
  const add = { name: 'Add shared expense' }

  it('is the main action, before Record settlement, and the empty list offers it too', async () => {
    const { view } = await renderScreen(true)
    expect(view.getAllByRole('button', add)).toHaveLength(2)
    expect(view.getByText('No shared expenses yet.')).toBeOnTheScreen()
    const actions = view.getAllByRole('button').map((button) => button.props.accessibilityLabel)
    expect(actions.indexOf('Add shared expense')).toBeLessThan(actions.indexOf('Record settlement'))
    await view.unmount()

    const filled = await renderScreen(true, { ...loaded, expenses: [expenseFixture()] })
    expect(filled.view.getAllByRole('button', add)).toHaveLength(1)
  })

  it('opens the list of transactions to choose from', async () => {
    mockRead.mockImplementation(() => new Promise(() => undefined))
    const { view } = await renderScreen(true)
    await fireEvent.press(view.getAllByRole('button', add)[0]!)
    expect(view.getByRole('header', { name: 'Choose a transaction' })).toBeOnTheScreen()
  })

  it('is not offered for an archived group, which still takes settlements', async () => {
    const { view } = await renderScreen(true, { ...loaded, group: { ...groupFixture, archived: true } })
    expect(view.queryAllByRole('button', add)).toHaveLength(0)
    expect(view.getByRole('button', { name: 'Record settlement' })).toBeEnabled()
  })

  it('is not offered to a household viewer', async () => {
    const { view } = await renderScreen(false)
    expect(view.getByText('No shared expenses yet.')).toBeOnTheScreen()
    expect(view.queryAllByRole('button', add)).toHaveLength(0)
    expect(view.queryByRole('button', { name: 'Record settlement' })).toBeNull()
  })
})

describe('Edit person', () => {
  const open = async (view: Awaited<ReturnType<typeof renderScreen>>['view'], name: string) => {
    await fireEvent.press(view.getByRole('button', { name: `Actions for ${name}` }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit person' }))
  }

  it('renames someone outside the household and changes their email, sending only what changed', async () => {
    const { view, client } = await renderScreen(true)
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    await open(view, 'Sam')
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Sam')
    await fireEvent.changeText(view.getByLabelText('Name'), ' Samuel ')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    await waitFor(() => expect(written()).toEqual([{ method: 'PATCH', path: '/v1/expense-groups/4/members/3', body: { name: 'Samuel' } }]))
    await waitFor(() => expect(view.queryByRole('header', { name: 'Edit person' })).toBeNull())
    expect(invalidate).toHaveBeenCalled()

    await open(view, 'Sam')
    await fireEvent.changeText(view.getByLabelText('Email (optional)'), '')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    await waitFor(() => expect(written()[1]).toEqual({ method: 'PATCH', path: '/v1/expense-groups/4/members/3', body: { email: null } }))
  })

  it('needs a name and an email that looks like one, and sends nothing unchanged', async () => {
    const { view } = await renderScreen(true)
    await open(view, 'Sam')
    await fireEvent.changeText(view.getByLabelText('Name'), ' ')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    expect(view.getByText('Give this person a name.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Name'), 'Sam')
    await fireEvent.changeText(view.getByLabelText('Email (optional)'), 'sam@')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    expect(view.getByText('That email does not look right.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Email (optional)'), 'sam@example.com')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    await waitFor(() => expect(view.queryByRole('header', { name: 'Edit person' })).toBeNull())
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('changes only the name of someone of the household, the reader included', async () => {
    const { view } = await renderScreen(true)
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Ana' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit person' }))
    expect(view.queryByLabelText('Email (optional)')).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Name'), 'Ana M.')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    await waitFor(() => expect(written()).toEqual([{ method: 'PATCH', path: '/v1/expense-groups/4/members/1', body: { name: 'Ana M.' } }]))
  })

  it('keeps the draft and says why the API refused it', async () => {
    mockWrite.mockRejectedValue(new ApiError('http', 404, { serverCode: 'not_found' }))
    const { view } = await renderScreen(true)
    await open(view, 'Sam')
    await fireEvent.changeText(view.getByLabelText('Name'), 'Samuel')
    await fireEvent.press(view.getByTestId('expense-group-person-save'))
    expect(await view.findByRole('alert')).toHaveTextContent('That group, person or transaction is no longer available. Refresh and try again.')
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Samuel')
  })

  it('still removes a person, after asking', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
    const { view } = await renderScreen(true)
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Sam' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Remove' }))
    await waitFor(() => expect(written()).toEqual([{ method: 'DELETE', path: '/v1/expense-groups/4/members/3', body: undefined }]))
    expect(alert).toHaveBeenCalled()
    alert.mockRestore()
  })

  it('offers a household viewer nothing on a person', async () => {
    const { view } = await renderScreen(false)
    expect(view.getByText('Sam')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /Actions for/ })).toBeNull()
  })
})

describe('Leaving the group', () => {
  const leave = async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => {
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Ana' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Leave group' }))
  }
  let alert: jest.SpyInstance
  beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined) })
  afterEach(() => alert.mockRestore())
  const confirm = () => act(async () => { alert.mock.calls[0][2][1].onPress() })

  it('asks the reader as themselves, like web, removes the reader and goes to the groups', async () => {
    const { view, onLeave } = await renderScreen(true)
    await leave(view)
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Leave this group?', 'You cannot leave while you have shared expenses or settlements in it.'])
    expect(written()).toEqual([])
    await confirm()
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(1))
    expect(written()).toEqual([{ method: 'DELETE', path: '/v1/expense-groups/4/members/1', body: undefined }])
  })

  it.each([
    ['the reader', leave, 'You have shared expenses or settlements in the group, so you cannot leave.'],
    ['someone else', async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => {
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Sam' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Remove' }))
    }, 'This person has shared expenses or settlements in the group, so they cannot be removed.'],
  ])('says over the page why %s cannot leave, wherever it is scrolled to', async (_who, ask, reason) => {
    mockWrite.mockRejectedValue(new ApiError('http', 409, { serverCode: 'expense_group_member_in_use' }))
    const { view, onLeave } = await renderScreen(true)
    await ask(view)
    await confirm()
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2))
    expect(alert.mock.calls[1]).toEqual(['Lisbon trip', reason])
    expect(onLeave).not.toHaveBeenCalled()
  })

  it.each([
    ['leaving', leave],
    ['removing someone', async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => {
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Sam' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Remove' }))
    }],
  ])('says nothing when %s was cancelled with the session', async (_what, ask) => {
    mockWrite.mockRejectedValue(new ApiError('cancelled'))
    const { view, onLeave } = await renderScreen(true)
    await ask(view)
    await confirm()
    await waitFor(() => expect(written()).toHaveLength(1))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('stays when someone else is removed', async () => {
    const { view, onLeave } = await renderScreen(true)
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Sam' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Remove' }))
    await confirm()
    await waitFor(() => expect(written()).toHaveLength(1))
    expect(onLeave).not.toHaveBeenCalled()
  })
})

it('shows every share under an expense in full, on as many lines as it takes', async () => {
  const names = ['Maximiliana Schwarzenberger', 'Bartholomeus van den Heuvel', 'Anna-Katharina Obermeier', 'Constantino Albuquerque']
  const members = names.map((name, index) => ({ ...groupFixture.members[0]!, expenseGroupMemberKey: index + 1, name, isYou: index === 0, position: index }))
  const shares = members.map((member) => ({ expenseGroupMemberKey: member.expenseGroupMemberKey, amount: -1234.5 }))
  const { view } = await renderScreen(true, { ...loaded, group: { ...groupFixture, members }, expenses: [expenseFixture({ shares })] })
  const line = view.getByText(names.map((name) => `${name} €1,234.50`).join(', '))
  expect(line.props.numberOfLines).toBeUndefined()
})

describe('Edit group', () => {
  it('keeps a currency update made elsewhere out of the name edit', async () => {
    const { view, refresh } = await renderScreen(true)
    await fireEvent.press(view.getByRole('button', { name: 'Edit group' }))
    await fireEvent.changeText(view.getByLabelText('Name'), 'Porto trip')
    await refresh({ ...loaded, group: { ...groupFixture, currencyCode: 'USD' } })
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))

    await waitFor(() => expect(written()).toEqual([{ method: 'PATCH', path: '/v1/expense-groups/4', body: { name: 'Porto trip' } }]))
  })

  it('renames the group and changes its currency, sending only what changed, then refreshes the group', async () => {
    const { view, client } = await renderScreen(true)
    const invalidate = jest.spyOn(client, 'invalidateQueries')

    await fireEvent.press(view.getByRole('button', { name: 'Edit group' }))
    expect(view.getByRole('header', { name: 'Edit group' })).toBeOnTheScreen()
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Lisbon trip')
    // Changing it moves nothing already recorded.
    expect(view.getByText('New settlements default to it. Shared expenses and settlements already recorded keep their own currency, and balances stay per currency.')).toBeOnTheScreen()

    await fireEvent.changeText(view.getByLabelText('Name'), '  Porto trip ')
    await fireEvent.press(view.getByRole('button', { name: 'Currency, EUR · Euro' }))
    await fireEvent.press(view.getByRole('radio', { name: 'USD · US Dollar' }))
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))

    await waitFor(() => expect(written()).toEqual([{ method: 'PATCH', path: '/v1/expense-groups/4', body: { name: 'Porto trip', currencyCode: 'USD' } }]))
    await waitFor(() => expect(view.queryByRole('header', { name: 'Edit group' })).toBeNull())
    expect(invalidate).toHaveBeenCalled()
  })

  it("names the currencies of the group and of a settlement in the reader's language, and finds one by its name", async () => {
    const { view } = await renderScreen(true, loaded, 'pt-PT')
    await fireEvent.press(view.getByRole('button', { name: 'Editar grupo' }))
    await chooseSwissFranc(view, /^Moeda, EUR · Euro$/)
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))
    await waitFor(() => expect(written()).toEqual([expect.objectContaining({ body: { currencyCode: 'CHF' } })]))
    await waitFor(() => expect(view.queryByRole('header', { name: 'Editar grupo' })).toBeNull())

    await fireEvent.press(view.getByRole('button', { name: 'Registar acerto' }))
    const name = await chooseSwissFranc(view, /^Moeda, EUR · Euro$/)
    expect(view.getByRole('button', { name: `Moeda, ${name}` })).toBeOnTheScreen()
  })

  it('sends a rename alone, and closes without a request when nothing changed', async () => {
    const { view } = await renderScreen(true)

    await fireEvent.press(view.getByRole('button', { name: 'Edit group' }))
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))
    await waitFor(() => expect(view.queryByRole('header', { name: 'Edit group' })).toBeNull())
    expect(mockWrite).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: 'Edit group' }))
    await fireEvent.changeText(view.getByLabelText('Name'), 'Porto trip')
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))
    await waitFor(() => expect(written()).toEqual([{ method: 'PATCH', path: '/v1/expense-groups/4', body: { name: 'Porto trip' } }]))
  })

  it('needs a name', async () => {
    const { view } = await renderScreen(true)

    await fireEvent.press(view.getByRole('button', { name: 'Edit group' }))
    await fireEvent.changeText(view.getByLabelText('Name'), '  ')
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))

    expect(view.getByText('Give the group a name.')).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('keeps the sheet open with the refusal in words, and the draft', async () => {
    mockWrite.mockRejectedValue(new ApiError('http', 404, { serverCode: 'not_found' }))
    const { view } = await renderScreen(true)

    await fireEvent.press(view.getByRole('button', { name: 'Edit group' }))
    await fireEvent.changeText(view.getByLabelText('Name'), 'Porto trip')
    await fireEvent.press(view.getByTestId('expense-group-edit-save'))

    expect(await view.findByRole('alert')).toHaveTextContent('That group, person or transaction is no longer available. Refresh and try again.')
    expect(view.getByRole('header', { name: 'Edit group' })).toBeOnTheScreen()
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Porto trip')
  })

  it('archives from the menu, which a household viewer does not get', async () => {
    const { view } = await renderScreen(true)
    expect(view.queryByRole('button', { name: 'Archive' })).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(written()).toEqual([{ method: 'PATCH', path: '/v1/expense-groups/4', body: { archived: true } }]))
    view.unmount()

    const viewer = await renderScreen(false)
    expect(viewer.view.queryByRole('button', { name: 'More actions' })).toBeNull()
  })

  it('offers no edit to a household viewer', async () => {
    const { view } = await renderScreen(false)
    expect(view.getByRole('header', { name: 'Lisbon trip' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit group' })).toBeNull()
  })
})

it.each([
  ['a new person', 'Add person', async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => fireEvent.press(view.getByRole('button', { name: 'Add person' }))],
  ['someone being edited', 'Edit person', async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => {
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Sam' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit person' }))
  }],
  ['the group being edited', 'Edit group', async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => fireEvent.press(view.getByRole('button', { name: 'Edit group' }))],
])('asks before what was typed for %s is lost', async (_form, title, open) => {
  const { view, client } = await renderScreen(true)
  const leave = () => fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
  const isOpen = () => view.queryByRole('header', { name: title }) !== null
  await open(view)
  await expectClosedAtOnce(leave, isOpen)
  await open(view)
  await fireEvent.changeText(view.getByLabelText('Name'), 'Somebody else')
  await expectAskedBeforeClosing(leave, isOpen)
  client.clear()
})

it('keeps a typed name when a household member is added beside it, and says who was added', async () => {
  const { view, client } = await renderScreen(true, loaded, 'en', [{ appuserKey: 9, name: 'Ines' }, { appuserKey: 10, name: 'Tom' }])
  const leave = () => fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
  const isOpen = () => view.queryByRole('header', { name: 'Add person' }) !== null
  await fireEvent.press(view.getByRole('button', { name: 'Add person' }))
  await fireEvent.changeText(view.getByLabelText('Name'), 'Somebody else')
  await fireEvent.press(view.getByRole('button', { name: 'Ines' }))
  expect(await view.findByText('Ines is now in the group.')).toBeOnTheScreen()
  expect(written()).toEqual([expect.objectContaining({ method: 'POST' })])
  expect(view.getByLabelText('Name').props.value).toBe('Somebody else')
  expect(view.queryByRole('button', { name: 'Ines' })).toBeNull()
  await expectAskedBeforeClosing(leave, isOpen)
  client.clear()
})

it('closes once a household member is added with nothing typed', async () => {
  const { view, client } = await renderScreen(true, loaded, 'en', [{ appuserKey: 9, name: 'Ines' }])
  await fireEvent.press(view.getByRole('button', { name: 'Add person' }))
  await fireEvent.press(view.getByRole('button', { name: 'Ines' }))
  await waitFor(() => expect(view.queryByRole('header', { name: 'Add person' })).toBeNull())
  client.clear()
})
