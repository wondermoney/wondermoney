import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { AccessibilityInfo, Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { ruleSchema } from './rules-contract'
import { RulesRoute } from './rules-route'

const mockWrite = jest.fn()
const mockRead = jest.fn()
let mockAccess = 'allowed'
let mockApply: { target: unknown; offer?: boolean } | null = null
let mockEditor: { visible: boolean; onClose: () => void; onSaved: (rule: unknown) => void } | null = null
jest.mock('expo-router', () => ({ useRouter: () => ({}) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: jest.fn() }) }))
jest.mock('./rule-editor-sheet', () => ({ RuleEditorSheet: (props: never) => { mockEditor = props; return null } }))
jest.mock('./rule-apply-offer', () => ({ RuleApplySheet: (props: never) => { mockApply = props; return null } }))
jest.mock('./rule-preset-offer', () => ({ RulePresetOffer: () => null }))

const makeRule = (ruleKey: number, name: string, overrides: Record<string, unknown> = {}) => ruleSchema.parse({
  ruleKey, name, match: 'all', active: true, stopProcessing: false, position: ruleKey, ownerAppuserKey: 2,
  conditions: [{ field: 'merchant', operator: 'equals', value: name }],
  actions: [{ type: 'mark_reviewed' }],
  ...overrides,
})
let rules = [makeRule(1, 'Rent'), makeRule(2, 'Coffee'), makeRule(3, 'Salary')]

const renderRoute = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <PrivacyModeProvider>
        <I18nextProvider i18n={i18n}><RulesRoute /></I18nextProvider>
      </PrivacyModeProvider>
    </QueryClientProvider>,
  )
}
type View = Awaited<ReturnType<typeof renderRoute>>
const order = (view: View) => view.getAllByTestId(/^rule-row-/).map((row) => row.props.testID)
const choose = async (view: View, name: string, item: string) => {
  await fireEvent.press(await view.findByRole('button', { name: `Actions for ${name}` }))
  await fireEvent.press(view.getByRole('menuitem', { name: item }))
}

describe('RulesRoute', () => {
  beforeEach(() => {
    jest.restoreAllMocks()
    mockWrite.mockReset()
    mockRead.mockReset()
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/rule') return { rules }
      throw new ApiError('network')
    })
    mockAccess = 'allowed'
    mockApply = null
    rules = [makeRule(1, 'Rent'), makeRule(2, 'Coffee'), makeRule(3, 'Salary')]
  })

  it('masks the saved amount thresholds in list summaries and accessibility labels', async () => {
    rules = [makeRule(2, 'Large purchases', { conditions: [{ field: 'amount', operator: 'between', min: 321.45, max: 654.77 }] })]
    const view = await renderRoute()
    expect(await view.findByText('Large purchases')).toBeOnTheScreen()
    expect(renderedText(view.toJSON())).not.toMatch(/321[.]45|654[.]77/)
    expect(renderedText(view.toJSON())).toContain('•••••')
  })

  it('saves the whole order after a move, shows it at once and reads it out', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(jest.fn())
    let answer: (value: unknown) => void = () => undefined
    mockWrite.mockImplementation((_endpoint, { commit }) => new Promise((resolve) => { answer = (value) => { commit(value); resolve(value) } }))
    const view = await renderRoute()
    await choose(view, 'Salary', 'Move up')
    await waitFor(() => expect(order(view)).toEqual(['rule-row-1', 'rule-row-3', 'rule-row-2']))
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'PUT', path: '/v1/rule/order' })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ ruleIds: [1, 3, 2] })
    // One order at a time: a second move would be sent over the first.
    expect(view.getByRole('button', { name: 'Actions for Rent' })).toBeDisabled()
    await act(async () => answer({ rules: [makeRule(1, 'Rent', { position: 0 }), makeRule(3, 'Salary', { position: 1 }), makeRule(2, 'Coffee', { position: 2 })] }))
    expect(order(view)).toEqual(['rule-row-1', 'rule-row-3', 'rule-row-2'])
    expect(announce).toHaveBeenCalledWith('Salary is now number 2 of 3.')
  })

  it('puts the order back and reads the rules again when they changed meanwhile', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    mockWrite.mockImplementation(async () => {
      rules = [makeRule(1, 'Rent'), makeRule(2, 'Coffee'), makeRule(3, 'Salary'), makeRule(4, 'Gym')]
      throw new ApiError('http', 409, { serverCode: 'rule_order_stale' })
    })
    const view = await renderRoute()
    await choose(view, 'Rent', 'Move down')
    await waitFor(() => expect(alert).toHaveBeenCalledWith('The new order could not be saved.', 'The rules changed in the meantime. The list is up to date now; try again.'))
    expect(await view.findByText('Gym')).toBeOnTheScreen()
    expect(order(view)).toEqual(['rule-row-1', 'rule-row-2', 'rule-row-3', 'rule-row-4'])
  })

  it('offers to apply a rule after saving it, unless it is off', async () => {
    const view = await renderRoute()
    await fireEvent.press(await view.findByRole('button', { name: 'Create rule' }))
    expect(mockEditor?.visible).toBe(true)
    await act(async () => mockEditor?.onSaved(makeRule(9, 'Gym', { active: false })))
    expect(mockEditor?.visible).toBe(false)
    expect(mockApply).toBeNull()
    await act(async () => mockEditor?.onSaved(makeRule(9, 'Gym')))
    expect(mockApply).toMatchObject({ target: 9, ruleName: 'Gym', offer: true })
  })

  it('applies all rules only through the sheet that asks first', async () => {
    const view = await renderRoute()
    await fireEvent.press(await view.findByRole('button', { name: 'Apply to existing transactions' }))
    expect(mockApply).toMatchObject({ target: 'all', offer: false })
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('reads the names again with the rules, on retry', async () => {
    let online = false
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (!online) throw new ApiError('network')
      if (endpoint.path === '/v1/rule') return { rules }
      if (endpoint.path.startsWith('/v1/tag')) return { tags: [{ tagKey: 7, name: 'Holiday', color: '#94a3b8' }] }
      if (endpoint.path.startsWith('/v1/account')) return { accounts: [] }
      return { categories: [] }
    })
    rules = [makeRule(1, 'Trips', { actions: [{ type: 'add_tags', tagIds: [7] }] })]
    const view = await renderRoute()
    const retry = await view.findByRole('button', { name: 'Retry' })
    online = true
    await fireEvent.press(retry)
    expect(await view.findByText(/Holiday/)).toBeOnTheScreen()
  })

  it('counts a rule someone else already deleted as deleted', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.())
    mockWrite.mockImplementation(async () => { rules = rules.slice(0, 2); throw new ApiError('http', 404, { serverCode: 'not_found' }) })
    const view = await renderRoute()
    await choose(view, 'Salary', 'Delete')
    await waitFor(() => expect(order(view)).toEqual(['rule-row-1', 'rule-row-2']))
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('says why a rule could not be switched on', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    rules = [makeRule(1, 'Trips', { active: false, actions: [{ type: 'add_tags', tagIds: [7] }] })]
    mockWrite.mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'rule_reference_not_found', requestPath: 'body.actions[0].tagIds' }))
    const view = await renderRoute()
    await fireEvent(await view.findByRole('switch'), 'valueChange', true)
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't update the rule", "Something this rule uses can't be found. Choose another tag, or change the action."))

    mockWrite.mockRejectedValueOnce(new ApiError('http', 404, { serverCode: 'not_found' }))
    await fireEvent(view.getByRole('switch'), 'valueChange', true)
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Couldn't update the rule", 'This rule no longer exists. The list is up to date now.'))
  })

  it("keeps another rule's editor open when an earlier save finishes late", async () => {
    const view = await renderRoute()
    await choose(view, 'Rent', 'Edit')
    const late = mockEditor?.onSaved
    await act(async () => mockEditor?.onClose())
    await choose(view, 'Coffee', 'Edit')
    await act(async () => late?.(makeRule(1, 'Rent')))
    expect(mockEditor).toMatchObject({ visible: true, rule: { ruleKey: 2 } })
    expect(mockApply).toBeNull()
  })

  it.each(['refused', 'checking'])('offers no change while the API would refuse it or that is not known (%s)', async (access) => {
    mockAccess = access
    const view = await renderRoute()
    expect(await view.findByText('Coffee')).toBeOnTheScreen()
    expect(view.queryByTestId('rules-create')).toBeNull()
    expect(view.queryByRole('switch')).toBeNull()
    expect(view.queryByTestId('rules-apply-all')).toBeNull()
  })
})
