import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'

import { formatIsoDate } from '@/components/ui/date-field'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { serverCurrencies } from '@/test/currency-picker'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { RecordSettlementScreen, type SettlementPrefill } from './record-settlement-screen'
import { groupFixture, suggestionFixture } from './test-fixtures'

const mockRead = jest.fn()
const mockWrite = jest.fn()

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  return Object.create(native, {
    Modal: {
      value: ({ children, onRequestClose, visible = true }: { children: ReactNode; onRequestClose: () => void; visible?: boolean }) =>
        visible ? <native.View {...{ testID: 'native-settlement-modal', onRequestClose }}>{children}</native.View> : null,
    },
  })
})

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

function serve() {
  mockRead.mockImplementation(async (endpoint: { path: string }) => {
    if (endpoint.path.startsWith('/v1/expense-groups/4/settlements/suggestions?')) {
      return { suggestions: [suggestionFixture(), suggestionFixture({ transactionKey: 78, description: 'Cash deposit', settlementAmount: 15, remainingAmount: 15 })] }
    }
    throw new Error(`Unexpected read ${endpoint.path}`)
  })
}

async function renderScreen(prefill: SettlementPrefill | null = null, hidden = false, currencies = serverCurrencies) {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } } })
  const onClose = jest.fn()
  const screen = (group = groupFixture) => (
    <QueryClientProvider client={client}>
      <PrivacyModeProvider hidden={hidden}>
        <I18nextProvider i18n={i18n}>
          <RecordSettlementScreen balanceCurrencies={currencies.length ? ['JPY'] : []} currencies={currencies} group={group} locale="en" onClose={onClose} prefill={prefill} />
        </I18nextProvider>
      </PrivacyModeProvider>
    </QueryClientProvider>
  )
  const view = await render(screen())
  return { view, onClose, client, refreshGroup: (group: typeof groupFixture) => view.rerender(screen(group)) }
}

const posted = () => mockWrite.mock.calls.map(([endpoint, options]) => ({ path: endpoint.path, body: options.body }))

beforeEach(() => {
  mockRead.mockReset()
  mockWrite.mockReset()
  mockWrite.mockImplementation(async (_endpoint, options: { commit: () => void }) => { options.commit(); return {} })
})

describe('Record settlement', () => {
  it('says which currency it is in when there is no list to choose from', async () => {
    const { view } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' }, false, [])
    expect(view.getByText('In EUR.')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /^Currency/ })).toBeNull()
  })

  it("offers every currency, with the one in use, the group's and those it has balances in first", async () => {
    const { view } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'GBP' })
    await fireEvent.press(view.getByRole('button', { name: 'Currency, GBP · British Pound' }))
    const offered = view.getAllByRole('radio').map((option) => option.props.accessibilityLabel as string).filter((label) => label.includes(' · '))
    expect(offered).toHaveLength(serverCurrencies.length)
    expect(offered.slice(0, 4)).toEqual(['GBP · British Pound', 'EUR · Euro', 'JPY · Japanese Yen', 'USD · US Dollar'])
  })

  it('keeps the settlement open when the native close is requested during a save', async () => {
    let finish!: (value: object) => void
    mockWrite.mockImplementation(() => new Promise<object>((resolve) => { finish = resolve }))
    serve()
    const { view, onClose } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' })
    await fireEvent(view.getByTestId('native-settlement-modal'), 'requestClose')
    expect(onClose).toHaveBeenCalledTimes(1)
    onClose.mockClear()
    await fireEvent.press(view.getByTestId('record-settlement-save'))
    await waitFor(() => expect(view.getByTestId('record-settlement-save')).toBeDisabled())
    await fireEvent(view.getByTestId('native-settlement-modal'), 'requestClose')
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => { finish({}) })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('requires a new payer when the selected person has left the group', async () => {
    serve()
    const { view, client, refreshGroup } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 10, currencyCode: 'EUR' })
    expect(view.getByTestId('record-settlement-save')).toBeEnabled()
    await refreshGroup({ ...groupFixture, members: groupFixture.members.filter((member) => member.expenseGroupMemberKey !== 3) })
    expect(view.getByTestId('record-settlement-save')).toBeDisabled()
    await fireEvent.press(view.getByTestId('record-settlement-save'))
    expect(posted()).toEqual([])
    await fireEvent.press(view.getByRole('button', { name: 'From, Choose' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Rui' }))
    await fireEvent.press(view.getByTestId('record-settlement-save'))
    await waitFor(() => expect(posted()[0]?.body.fromMemberId).toBe(2))
    client.clear()
  })
  it('can unlink a transaction after a search filters it out', async () => {
    serve()
    const { view, client } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' })
    await fireEvent.press(await view.findByRole('radio', { name: /Sam/ }))
    mockRead.mockResolvedValueOnce({ suggestions: [] })
    await fireEvent.changeText(view.getByLabelText('Search transactions'), 'another payment')
    await view.findByText('No matching transactions.')
    await fireEvent.press(view.getByRole('button', { name: 'Unlink transaction' }))

    await fireEvent.press(view.getByTestId('record-settlement-save'))
    await waitFor(() => expect(posted()[0]?.body.transactionId).toBeNull())
    client.clear()
  })

  it('keeps an impossible settlement date out of the request', async () => {
    const { view, client } = await renderScreen({ fromMemberKey: 2, toMemberKey: 1, amount: 10, currencyCode: 'EUR' })
    await fireEvent.changeText(view.getByLabelText('Date'), '2026-02-30')
    expect(view.getByTestId('record-settlement-save')).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Date'), '2028-02-29')
    await fireEvent.press(view.getByTestId('record-settlement-save'))
    await waitFor(() => expect(posted()[0]?.body.settledOn).toBe('2028-02-29'))
    client.clear()
  })

  it('starts from a suggested payment and links the transaction that brought the money in', async () => {
    serve()
    const { view, onClose, client } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' })
    expect(view.getByRole('header', { name: 'Record settlement' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'From, Sam' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'To, Ana (you)' })).toBeOnTheScreen()
    expect(view.getByLabelText('Amount in EUR')).toHaveDisplayValue('20')
    expect(view.getByRole('button', { name: 'Currency, EUR · Euro' })).toBeOnTheScreen()

    // Sam is outside the household and Ana in it: the money can be linked.
    expect(view.getByText('Linked transaction')).toBeOnTheScreen()
    const suggestion = await view.findByRole('radio', { name: /^Transfer from Sam, €20\.00/ })
    expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/expense-groups/4/settlements/suggestions?fromMemberId=3&toMemberId=1&currencyCode=EUR&limit=10' }))
    await fireEvent.press(suggestion)
    expect(view.getByRole('radio', { name: /^Transfer from Sam/ })).toBeChecked()
    await fireEvent.changeText(view.getByLabelText('Notes'), ' Bank transfer ')

    await fireEvent.press(view.getByTestId('record-settlement-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(posted()).toEqual([{
      path: '/v1/expense-groups/4/settlements',
      body: { fromMemberId: 3, toMemberId: 1, amount: 20, settledOn: formatIsoDate(new Date()), currencyCode: 'EUR', notes: 'Bank transfer', transactionId: 77 },
    }])
    client.clear()
  })

  it('caps the amount at what is left on the linked transaction', async () => {
    serve()
    const { view, client } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' })
    await fireEvent.press(await view.findByRole('radio', { name: /^Cash deposit/ }))
    // Choosing it brings the amount down to the 15 still unlinked.
    expect(view.getByLabelText('Amount in EUR')).toHaveDisplayValue('15')
    await fireEvent.changeText(view.getByLabelText('Amount in EUR'), '18')
    expect(view.getByText('At most €15.00 is left on the linked transaction.')).toBeOnTheScreen()
    expect(view.getByTestId('record-settlement-save')).toBeDisabled()
    client.clear()
  })

  it('keeps an unreadable draft when the user links a transaction', async () => {
    serve()
    const { view, client } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 10, currencyCode: 'EUR' })
    await fireEvent.changeText(view.getByLabelText('Amount in EUR'), '12..5')
    await fireEvent.press(await view.findByRole('radio', { name: /^Cash deposit/ }))

    expect(view.getByLabelText('Amount in EUR')).toHaveDisplayValue('12..5')
    expect(view.getByTestId('record-settlement-save')).toBeDisabled()
    expect(posted()).toEqual([])
    client.clear()
  })

  it('offers no transaction between two people of the household, and refuses paying oneself', async () => {
    serve()
    const { view, client } = await renderScreen({ fromMemberKey: 2, toMemberKey: 1, amount: 10, currencyCode: 'EUR' })
    expect(view.queryByText('Linked transaction')).not.toBeOnTheScreen()
    expect(mockRead).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'To, Ana (you)' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Rui' }))
    expect(view.getByText('Choose two different people.')).toBeOnTheScreen()
    expect(view.getByTestId('record-settlement-save')).toBeDisabled()
    client.clear()
  })

  it('records one from scratch and words a refusal', async () => {
    serve()
    mockWrite.mockRejectedValue(new ApiError('http', 400, { serverCode: 'expense_group_amount_exceeded' }))
    const { view, onClose, client } = await renderScreen()
    expect(view.getByTestId('record-settlement-save')).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'From, Choose' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Rui' }))
    await fireEvent.press(view.getByRole('button', { name: 'To, Choose' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Ana (you)' }))
    await fireEvent.changeText(view.getByLabelText('Amount in EUR'), '12.5')
    await fireEvent.press(view.getByTestId('record-settlement-save'))
    expect(await view.findByRole('alert')).toHaveTextContent('That is more than what is left on the linked transaction.')
    expect(posted()[0]?.body).toMatchObject({ fromMemberId: 2, toMemberId: 1, amount: 12.5, transactionId: null, notes: null })
    expect(onClose).not.toHaveBeenCalled()
    client.clear()
  })
})

it('masks settlement suggestions without a currency in text and accessible labels', async () => {
  mockRead.mockResolvedValue({ suggestions: [suggestionFixture({ currencyCode: null, settlementAmount: 876.54, remainingAmount: 743.21 })] })
  const { view, client } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' }, true)
  await view.findByRole('radio', { name: /^Transfer from Sam/ })
  await waitFor(() => expect(renderedText(view.toJSON())).toContain('•••••'))
  expect(renderedText(view.toJSON())).not.toMatch(/876[.]54|743[.]21/)
  client.clear()
})

it('asks before a settlement that was changed is lost, and not about a suggested one', async () => {
  serve()
  const { view, onClose, client } = await renderScreen({ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' })
  const back = () => fireEvent(view.getByTestId('native-settlement-modal'), 'requestClose')
  const close = () => fireEvent.press(view.getByRole('button', { name: 'Close' }))
  const isOpen = () => onClose.mock.calls.length === 0
  for (const leave of [back, close]) {
    await expectClosedAtOnce(leave, isOpen)
    onClose.mockClear()
    await fireEvent.changeText(view.getByLabelText('Notes'), 'Dinner')
    await expectAskedBeforeClosing(leave, isOpen)
    onClose.mockClear()
    await fireEvent.changeText(view.getByLabelText('Notes'), '')
  }

  // Without an answer it may be recorded: only what is typed after it can still be lost.
  mockWrite.mockRejectedValue(new ApiError('network'))
  await fireEvent.changeText(view.getByLabelText('Notes'), 'Dinner')
  await fireEvent.press(view.getByTestId('record-settlement-save'))
  await waitFor(() => expect(view.getByText("We couldn't confirm the save")).toBeOnTheScreen())
  await expectClosedAtOnce(back, isOpen)
  onClose.mockClear()
  await fireEvent.changeText(view.getByLabelText('Notes'), 'Dinner and taxi')
  await expectAskedBeforeClosing(back, isOpen)
  client.clear()
})
