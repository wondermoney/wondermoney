import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { serverCurrencies } from '@/test/currency-picker'

import { RuleEditorSheet } from './rule-editor-sheet'
import { ruleSchema } from './rules-contract'
import { ruleToEditorForm, seedRuleFromTransaction } from './rules-view-model'
import { rulesKey } from './use-rules'

const mockWrite = jest.fn()
const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const savedRule = ruleSchema.parse({
  ruleKey: 11,
  name: 'Corner shop',
  active: true,
  match: 'all',
  stopProcessing: false,
  conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner shop' }],
  actions: [{ type: 'set_category', categoryId: 9 }],
  position: 0,
  ownerAppuserKey: 2,
})

const renderSheet = async (props: { language?: string; rule?: ReturnType<typeof ruleSchema.parse> | null; seed?: ReturnType<typeof seedRuleFromTransaction> | null; onSaved?: (rule: unknown) => void; onClose?: () => void }) => {
  const i18n = await initMobileI18n(props.language ?? 'en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <RuleEditorSheet
          onClose={props.onClose ?? jest.fn()}
          onSaved={props.onSaved ?? jest.fn()}
          rule={props.rule ?? null}
          seed={props.seed ?? null}
          visible
        />
      </I18nextProvider>
    </QueryClientProvider>,
  )
  return { view, client }
}

const bodyOf = (path: string) => {
  const call = mockWrite.mock.calls.find(([endpoint]) => endpoint.path === path)
  return call?.[1]?.body
}

const category = (categoryKey: number, name: string, childCategory: unknown[] = []) => ({ categoryKey, name, isSystemCategory: false, bgColor: null, icon: null, excludeFromSpending: false, childCategory })
const LISTS: Record<string, unknown> = {
  '/v1/category': { categories: [category(9, 'Groceries', [category(10, 'Bakery')])] },
  '/v1/account': { accounts: [{ accountKey: 1, accountName: 'Daily account' }, { accountKey: 2, accountName: 'Shared account', myAccess: 'read' }] },
  '/v1/tag': { tags: [{ tagKey: 7, name: 'Holiday', color: '#94a3b8' }, { tagKey: 8, name: 'Work', color: '#94a3b8' }] },
  '/v1/account/transaction-types': { transactionTypes: [{ transactionTypeKey: 1, name: 'CARD_PAYMENT' }, { transactionTypeKey: 2, name: 'FEE' }] },
  '/v1/account/currencies': { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }, { currencyKey: 2, code: 'USD', description: 'US Dollar' }] },
}

describe('RuleEditorSheet', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRead.mockImplementation(async (endpoint: { path: string }) => LISTS[endpoint.path.split('?')[0]])
  })

  it('does not present a previous condition count while the new rule is checked', async () => {
    mockWrite.mockImplementation(async (_endpoint, options) => ({
      matchCount: options.body.conditions[0].value === 'Corner shop' ? 3 : 1,
      changeCount: 1,
      transactions: [],
    }))
    const { view } = await renderSheet({ seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: 9 }) })
    expect(await view.findByText('3 transactions match · 1 would change')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Value for condition 1'), 'Cafe')
    expect(view.queryByText('3 transactions match · 1 would change')).not.toBeOnTheScreen()
    expect(await view.findByText('1 transaction matches · 1 would change')).toBeOnTheScreen()
  })

  it('pre-fills a rule from a transaction, shows the preview count and saves it switched on', async () => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/rule/preview') return { matchCount: 3, changeCount: 2, transactions: [] }
      if (endpoint.path === '/v1/rule') return { rule: savedRule }
      throw new Error(`unexpected ${endpoint.path}`)
    })
    const onSaved = jest.fn()
    const { view } = await renderSheet({
      seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: 'CARD PURCHASE', categoryId: 9 }),
      onSaved,
    })

    await waitFor(() => expect(view.getByText('3 transactions match · 2 would change')).toBeOnTheScreen())
    expect(bodyOf('/v1/rule/preview')).toEqual({
      match: 'all',
      conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner shop' }],
      actions: [{ type: 'set_category', categoryId: 9 }],
      limit: 5,
    })

    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedRule))
    expect(bodyOf('/v1/rule')).toEqual({
      name: 'Corner shop',
      active: true,
      match: 'all',
      stopProcessing: false,
      conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner shop' }],
      actions: [{ type: 'set_category', categoryId: 9 }],
    })
  })

  it('saves an unchanged Portuguese amount threshold at its original scale', async () => {
    const rule = ruleSchema.parse({ ...savedRule, conditions: [{ field: 'amount', operator: 'gte', value: 1.234 }] })
    mockWrite.mockImplementation(async (endpoint: { path: string }) => endpoint.path === '/v1/rule/preview'
      ? { matchCount: 0, changeCount: 0, transactions: [] }
      : { rule })
    const { view } = await renderSheet({ rule, language: 'pt-PT' })
    expect(view.getByDisplayValue('1,234')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Nome'), 'Compras grandes')
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    // The threshold reads back as it was, so only the name is a change.
    await waitFor(() => expect(bodyOf('/v1/rule/11')).toEqual({ name: 'Compras grandes' }))
  })

  it('edits a supported rule and keeps a merchant saved by id', async () => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/rule/preview') return { matchCount: 0, changeCount: 0, transactions: [] }
      if (endpoint.path === '/v1/rule/4') return { rule: savedRule }
      throw new Error(`unexpected ${endpoint.path}`)
    })
    const rule = ruleSchema.parse({
      ...savedRule,
      ruleKey: 4,
      conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'CARD' }],
      actions: [{ type: 'set_merchant', merchantId: 5 }],
    })
    const onSaved = jest.fn()
    const { view } = await renderSheet({ rule, onSaved })
    expect(view.getByText('The merchant saved with this rule')).toBeOnTheScreen()

    await fireEvent.press(view.getByRole('button', { name: 'Add action' }))
    await fireEvent(view.getByTestId('rule-editor-stop'), 'valueChange', true)
    expect(view.getByRole('button', { name: 'Action 2, Set category' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Remove action 2' }))
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedRule))
    // Only what changed: sending the actions would make this person the rule's owner.
    expect(bodyOf('/v1/rule/4')).toEqual({ stopProcessing: true })
  })

  it.each([
    ['an empty rule', {}],
    ['a rule filled in from a transaction', { seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: 9 }) }],
    ['a saved rule', { rule: savedRule }],
  ])('closes %s at once, and asks once it has changed', async (_rule, props) => {
    mockWrite.mockResolvedValue({ matchCount: 0, changeCount: 0, transactions: [] })
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const onClose = jest.fn()
    const { view } = await renderSheet({ ...props, onClose })
    // The first is the area around the sheet, which Android Back stands for too; the last its ✕.
    const ways = () => view.getAllByRole('button', { name: 'Close' })
    for (const way of ways()) await fireEvent.press(way)
    expect(onClose).toHaveBeenCalledTimes(ways().length)
    // A row added and taken out again leaves the rule as it was.
    await fireEvent.press(view.getByRole('button', { name: 'Add condition' }))
    await fireEvent.press(ways()[0]!)
    expect(alert).toHaveBeenCalledTimes(1)
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.())
    await fireEvent.press(view.getByRole('button', { name: 'Remove condition 2' }))
    onClose.mockClear()
    await fireEvent.press(ways()[0]!)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledTimes(1)

    await fireEvent.changeText(view.getByTestId('rule-editor-name'), 'Groceries')
    await fireEvent.press(ways().at(-1)!)
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(alert).toHaveBeenCalledTimes(2)
    alert.mockRestore()
  })

  it('closes at once while the rule is being saved, and when it may already be saved as it is', async () => {
    let fail: (error: Error) => void = () => undefined
    mockWrite.mockImplementation((endpoint: { path: string }) => endpoint.path === '/v1/rule'
      ? new Promise((_resolve, reject) => { fail = reject })
      : Promise.resolve({ matchCount: 0, changeCount: 0, transactions: [] }))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const onClose = jest.fn()
    const { view } = await renderSheet({ seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: 9 }), onClose })
    await fireEvent.changeText(view.getByTestId('rule-editor-name'), 'Groceries')
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    const close = () => fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
    await waitFor(() => expect(view.getByTestId('rule-editor-save')).toBeDisabled())
    await close()
    await act(async () => fail(new ApiError('network')))
    expect(await view.findByText("We couldn't confirm the save")).toBeOnTheScreen()
    await close()
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(alert).not.toHaveBeenCalled()

    await fireEvent.changeText(view.getByTestId('rule-editor-name'), 'Groceries and more')
    await close()
    expect(alert).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(2)
    alert.mockRestore()
  })

  it('sends one request for two quick taps on Save', async () => {
    let answer: (value: unknown) => void = () => undefined
    mockWrite.mockImplementation((endpoint: { path: string }) => endpoint.path === '/v1/rule/preview'
      ? Promise.resolve({ matchCount: 0, changeCount: 0, transactions: [] })
      : new Promise((resolve) => { answer = resolve }))
    const { view } = await renderSheet({ rule: savedRule })
    await fireEvent.changeText(view.getByLabelText('Name'), 'Bread and cakes')
    const save = view.getByTestId('rule-editor-save')
    await act(async () => { await fireEvent.press(save); await fireEvent.press(save) })
    expect(mockWrite.mock.calls.filter(([endpoint]) => endpoint.path === '/v1/rule/11')).toHaveLength(1)
    await act(async () => answer({ rule: savedRule }))
  })

  it.each([
    ['the connection was lost', new ApiError('network')],
    ['the answer could not be read', new ApiError('invalid-response')],
    ['the server failed', new ApiError('http', 502)],
  ])('says that a new rule may have been saved, and adds no second one before the rules were read, when %s', async (_name, error) => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/rule/preview') return { matchCount: 0, changeCount: 0, transactions: [] }
      throw error
    })
    const { view, client } = await renderSheet({ seed: ruleToEditorForm(savedRule, 'en') })
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    expect(await view.findByText("We couldn't confirm the save")).toBeOnTheScreen()
    expect(view.queryByText(/could not be saved/)).toBeNull()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rules', 'read', 4], exact: true })
    const saves = () => mockWrite.mock.calls.filter(([endpoint]) => endpoint.path === '/v1/rule')
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    expect(saves()).toHaveLength(1)
    mockRead.mockResolvedValueOnce({ rules: [] })
    await fireEvent.press(view.getByRole('button', { name: 'Check now' }))
    expect(await view.findByText("We didn't find it")).toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    expect(saves()).toHaveLength(2)
  })

  it('offers to load the categories again when they could not be loaded', async () => {
    mockWrite.mockResolvedValue({ matchCount: 0, changeCount: 0, transactions: [] })
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path.startsWith('/v1/category')) throw new ApiError('network')
      return LISTS[endpoint.path.split('?')[0]]
    })
    const { view } = await renderSheet({ rule: savedRule })
    const retry = await view.findByRole('button', { name: 'Retry' })
    expect(view.queryByText('(deleted)')).toBeNull()
    mockRead.mockImplementation(async (endpoint: { path: string }) => LISTS[endpoint.path.split('?')[0]])
    await fireEvent.press(retry)
    expect(await view.findByRole('button', { name: 'Category, Groceries' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('sends nothing for a rule saved as it was', async () => {
    mockWrite.mockResolvedValue({ matchCount: 0, changeCount: 0, transactions: [] })
    const onSaved = jest.fn()
    const { view } = await renderSheet({ rule: savedRule, onSaved })
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedRule))
    expect(bodyOf('/v1/rule/11')).toBeUndefined()
  })

  it("names currencies in the reader's language and finds one by any of its names", async () => {
    mockRead.mockImplementation(async (endpoint: { path: string }) => ({ ...LISTS, '/v1/account/currencies': { currencies: serverCurrencies } })[endpoint.path.split('?')[0]])
    mockWrite.mockResolvedValue({ matchCount: 0, changeCount: 0, transactions: [] })
    const rule = ruleSchema.parse({ ...savedRule, conditions: [{ field: 'currency', operator: 'in', values: ['CZK'] }] })
    const { view } = await renderSheet({ rule, language: 'pt-PT' })
    await fireEvent.press(await view.findByRole('button', { name: 'Valor da condição 1, CZK (Coroa checa)' }))
    for (const typed of ['franco suico', 'suíço', 'swiss', 'chf']) {
      await fireEvent.changeText(view.getByLabelText('Pesquisar'), typed)
      expect(view.getAllByRole('checkbox').map((row) => row.props.accessibilityLabel)).toEqual(['CHF (Franco suíço)'])
    }
  })

  it('builds a rule with every kind of condition and with tags', async () => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => endpoint.path === '/v1/rule/preview'
      ? { matchCount: 0, changeCount: 0, transactions: [] }
      : { rule: savedRule })
    const { view } = await renderSheet({})
    const press = async (name: string) => { await fireEvent.press(await view.findByRole('button', { name })) }
    const pick = async (role: 'radio' | 'checkbox', name: string) => { await fireEvent.press(await view.findByRole(role, { name })) }
    await fireEvent.changeText(view.getByLabelText('Name'), 'Everything')

    await press('Field for condition 1, Description')
    await pick('radio', 'Direction')
    expect(view.queryByRole('button', { name: /Comparison for condition 1/ })).toBeNull()
    await press('Value for condition 1, Money out')
    await pick('radio', 'Money in')

    const list = async (position: number, field: string, values: string[]) => {
      await press('Add condition')
      await press(`Field for condition ${position}, Description`)
      await pick('radio', field)
      await press(`Value for condition ${position}, Choose`)
      for (const value of values) await pick('checkbox', value)
      await press('Done')
    }
    await list(2, 'Account', ['Daily account'])
    await list(3, 'Category', ['Uncategorized', 'Groceries › Bakery'])
    await list(4, 'Transaction type', ['Fee'])
    await list(5, 'Currency', ['EUR (Euro)', 'USD (US Dollar)'])
    await press('Comparison for condition 5, is any of')
    await pick('radio', 'is none of')

    await press('Action 1, Set category')
    await pick('radio', 'Add tags')
    await press('Tags, Choose')
    await pick('checkbox', 'Holiday')
    await press('Done')
    await press('Add action')
    await press('Action 2, Set category')
    // Each kind of action can appear only once, so one that is used is not offered again.
    expect(view.queryByRole('radio', { name: 'Add tags' })).toBeNull()
    await pick('radio', 'Add notes')
    await fireEvent.changeText(view.getByLabelText('Notes'), 'From a rule')
    await fireEvent.press(view.getByTestId('rule-editor-save'))

    await waitFor(() => expect(bodyOf('/v1/rule')).toEqual({
      name: 'Everything',
      active: true,
      match: 'all',
      stopProcessing: false,
      conditions: [
        { field: 'direction', operator: 'is', value: 'in' },
        { field: 'account', operator: 'in', values: [1] },
        { field: 'category', operator: 'in', values: ['uncategorized', 10] },
        { field: 'transactionType', operator: 'in', values: ['FEE'] },
        { field: 'currency', operator: 'not_in', values: ['EUR', 'USD'] },
      ],
      actions: [{ type: 'add_tags', tagIds: [7] }, { type: 'set_notes', value: 'From a rule' }],
    }))
  })

  it('leaves out accounts this person can only view, unless the rule already has them', async () => {
    mockWrite.mockResolvedValue({ matchCount: 0, changeCount: 0, transactions: [] })
    const withAccount = (values: number[]) => ruleSchema.parse({ ...savedRule, conditions: [{ field: 'account', operator: 'in', values }] })
    const { view } = await renderSheet({ rule: withAccount([1]) })
    await fireEvent.press(await view.findByRole('button', { name: 'Value for condition 1, Daily account' }))
    expect(view.queryByRole('checkbox', { name: 'Shared account' })).toBeNull()
    await view.unmount()

    const other = await renderSheet({ rule: withAccount([1, 2]) })
    await fireEvent.press(await other.view.findByRole('button', { name: 'Value for condition 1, Daily account, Shared account' }))
    await fireEvent.press(other.view.getByRole('checkbox', { name: 'Shared account' }))
    expect(other.view.getByRole('checkbox', { name: 'Shared account' })).not.toBeChecked()
  })

  it('names a deleted tag and category, and lets the tag be taken out', async () => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => endpoint.path === '/v1/rule/preview'
      ? { matchCount: 0, changeCount: 0, transactions: [] }
      : { rule: savedRule })
    const rule = ruleSchema.parse({ ...savedRule, actions: [{ type: 'set_category', categoryId: 99 }, { type: 'add_tags', tagIds: [7, 98] }] })
    const { view } = await renderSheet({ rule })
    expect(await view.findByRole('button', { name: 'Category, (deleted)' })).toBeOnTheScreen()
    await fireEvent.press(await view.findByRole('button', { name: 'Tags, Holiday, (deleted)' }))
    await fireEvent.press(view.getByRole('checkbox', { name: '(deleted)' }))
    await fireEvent.press(view.getByRole('button', { name: 'Done' }))
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(bodyOf('/v1/rule/11')).toEqual({ actions: [{ type: 'set_category', categoryId: 99 }, { type: 'add_tags', tagIds: [7] }] }))
  })

  it('lists the most recent matches with what the rule would change', async () => {
    mockWrite.mockResolvedValue({
      matchCount: 40,
      changeCount: 1,
      transactions: [
        { transactionKey: 1, transactionDate: '2026-08-01T00:00:00.000Z', description: 'CARD 1', merchantName: 'Corner shop', accountName: 'Daily account', amount: -4.5, currency: 'EUR', categoryKey: null, hidden: false, changes: { categoryKey: 9, addTagKeys: [7] } },
        { transactionKey: 2, transactionDate: null, description: 'CARD 2', merchantName: null, accountName: null, amount: null, currency: null, categoryKey: 9, hidden: true, changes: {} },
      ],
    })
    const { view } = await renderSheet({ rule: savedRule })
    expect(await view.findByText('40 transactions match · 1 would change')).toBeOnTheScreen()
    expect(view.getByText('The 2 most recent matches')).toBeOnTheScreen()
    expect(view.getByText('and 38 more')).toBeOnTheScreen()
    expect(await view.findByText('Category: Groceries · Tags: Holiday')).toBeOnTheScreen()
    expect(view.getByText('No change')).toBeOnTheScreen()
    expect(view.getByText('A match stays as it is when it already has these values, or where you set the value by hand.')).toBeOnTheScreen()
  })

  it('says why nothing can be added past the most conditions a rule can have', async () => {
    mockWrite.mockResolvedValue({ matchCount: 0, changeCount: 0, transactions: [] })
    const rule = ruleSchema.parse({ ...savedRule, conditions: Array.from({ length: 20 }, (_, index) => ({ field: 'merchant', operator: 'equals', value: `Shop ${index}` })) })
    const { view } = await renderSheet({ rule })
    expect(view.getByText('A rule can have up to 20 conditions.')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Add condition' })).toBeNull()
  })

  it('opens a rule with a part it does not know read-only, with no way to save it', async () => {
    const rule = ruleSchema.parse({
      ...savedRule,
      conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner shop' }, { field: 'weekday', operator: 'in', values: [1] }],
    })
    const { view } = await renderSheet({ rule })

    expect(view.getByText("This rule can't be edited here")).toBeOnTheScreen()
    expect(view.getByText("It uses something this version of the app doesn't know yet. Update the app, or edit the rule in the web app.")).toBeOnTheScreen()
    expect(view.queryByTestId('rule-editor-save')).toBeNull()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('does not call the API for an incomplete rule and says what is missing', async () => {
    const { view } = await renderSheet({
      seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: null }),
    })

    await fireEvent.press(view.getByTestId('rule-editor-save'))

    expect(view.getByText('Choose a category.')).toBeOnTheScreen()
    expect(view.getByText('Something is missing or not right. Check the fields marked above.')).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it.each([
    ['en', 'The rule could not be saved. A household can have up to 321 rules. Delete one to add another.'],
    ['es', 'No se pudo guardar la regla. Un hogar puede tener hasta 321 reglas. Elimina una para añadir otra.'],
    ['pt-PT', 'Não foi possível guardar a regra. Um agregado pode ter até 321 regras. Elimina uma para adicionar outra.'],
    ['it', "Impossibile salvare la regola. Una famiglia può avere al massimo 321 regole. Eliminane una per aggiungerne un'altra."],
    ['fr', 'La règle n’a pas pu être enregistrée. Un foyer peut avoir jusqu’à 321 règles. Supprimez-en une pour en ajouter une autre.'],
    ['de', 'Die Regel konnte nicht gespeichert werden. Ein Haushalt kann bis zu 321 Regeln haben. Löschen Sie eine, um eine neue hinzuzufügen.'],
  ])('says in %s how many rules a household can have when it has them all', async (language, message) => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/rule/preview') return { matchCount: 0, changeCount: 0, transactions: [] }
      throw new ApiError('http', 400, { serverCode: 'rule_limit_reached', max: 321 })
    })
    const { view } = await renderSheet({ language, seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: 9 }) })
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    expect(await view.findByText(message)).toBeOnTheScreen()
  })

  it.each([
    ['en', 'The rule could not be saved. This rule no longer exists. To keep your changes, create a new rule.'],
    ['es', 'No se pudo guardar la regla. Esta regla ya no existe. Para conservar tus cambios, crea una regla nueva.'],
    ['pt-PT', 'Não foi possível guardar a regra. Esta regra já não existe. Para manteres as tuas alterações, cria uma regra nova.'],
    ['it', 'Impossibile salvare la regola. Questa regola non esiste più. Per conservare le modifiche, crea una nuova regola.'],
    ['fr', 'La règle n’a pas pu être enregistrée. Cette règle n’existe plus. Pour conserver vos modifications, créez une nouvelle règle.'],
    ['de', 'Die Regel konnte nicht gespeichert werden. Diese Regel gibt es nicht mehr. Um Ihre Änderungen zu behalten, erstellen Sie eine neue Regel.'],
  ])('says in %s what to do when the rule was deleted while it was being edited, refreshes the list and keeps the edits', async (language, message) => {
    mockWrite.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/rule/preview') return { matchCount: 0, changeCount: 0, transactions: [] }
      throw new ApiError('http', 404, { serverCode: 'not_found' })
    })
    const { view, client } = await renderSheet({ language, rule: savedRule })
    client.setQueryData(rulesKey(4), { rules: [savedRule] })
    await fireEvent.changeText(view.getAllByDisplayValue('Corner shop')[0], 'Bread and cakes')
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    expect(await view.findByText(message)).toBeOnTheScreen()
    expect(client.getQueryState(rulesKey(4))?.isInvalidated).toBe(true)
    expect(view.getByDisplayValue('Bread and cakes')).toBeOnTheScreen()
  })

  describe('when something the rule names is not found', () => {
    const notFound = (requestPath?: string) => new ApiError('http', 400, { serverCode: 'rule_reference_not_found', requestPath })
    const withMissingMerchant = ruleSchema.parse({ ...savedRule, ruleKey: 4, actions: [{ type: 'mark_reviewed' }, { type: 'set_merchant', merchantId: 5 }] })
    const chooseMerchant = 'Choose another merchant, or change the action.'
    const previewed = { matchCount: 1, changeCount: 1, transactions: [] }
    const answer = ({ preview = previewed, save }: { preview?: unknown; save: unknown }) => mockWrite.mockImplementation(async (endpoint: { path: string }) => {
      const result = endpoint.path === '/v1/rule/preview' ? preview : save
      if (result instanceof Error) throw result
      return result
    })

    it('says at the action what to change after saving, keeps the edits and stops once it is changed', async () => {
      answer({ save: notFound('body.actions[1].merchantId') })
      const onSaved = jest.fn()
      const { view } = await renderSheet({ rule: withMissingMerchant, onSaved })
      await fireEvent.changeText(view.getByLabelText('Name'), 'Bread and cakes')

      await fireEvent.press(view.getByTestId('rule-editor-save'))

      expect(await view.findByRole('alert', { name: chooseMerchant })).toBeOnTheScreen()
      expect(view.getByText(`The rule could not be saved. ${chooseMerchant}`)).toBeOnTheScreen()
      expect(onSaved).not.toHaveBeenCalled()
      expect(view.getByDisplayValue('Bread and cakes')).toBeOnTheScreen()

      await fireEvent.changeText(view.getByLabelText('Merchant'), 'Bakery')
      expect(view.queryByText(chooseMerchant)).toBeNull()
      expect(view.queryByText(/could not be saved/)).toBeNull()
    })

    it('says at the condition which account to change', async () => {
      const chooseAccount = 'Choose another account, or change the condition.'
      answer({ save: notFound('body.conditions[0].values') })
      const rule = ruleSchema.parse({ ...savedRule, conditions: [{ field: 'account', operator: 'in', values: [1] }] })
      const { view } = await renderSheet({ rule })
      await fireEvent.changeText(view.getByLabelText('Name'), 'Bread and cakes')
      await fireEvent.press(view.getByTestId('rule-editor-save'))
      expect(await view.findByRole('alert', { name: chooseAccount })).toBeOnTheScreen()
      expect(view.getByText(`The rule could not be saved. ${chooseAccount}`)).toBeOnTheScreen()
    })

    it('keeps the message while another row changes, until a newer preview answers', async () => {
      answer({ save: notFound('body.actions[1].merchantId') })
      const { view } = await renderSheet({ rule: withMissingMerchant })
      await fireEvent.changeText(view.getByLabelText('Name'), 'Bread and cakes')
      await fireEvent.press(view.getByTestId('rule-editor-save'))
      expect(await view.findByRole('alert', { name: chooseMerchant })).toBeOnTheScreen()

      await fireEvent.changeText(view.getByLabelText('Value for condition 1'), 'Cafe')

      expect(view.getByRole('alert', { name: chooseMerchant })).toBeOnTheScreen()
      expect(view.getByText(`The rule could not be saved. ${chooseMerchant}`)).toBeOnTheScreen()
      await waitFor(() => expect(view.queryByText(/another merchant/)).toBeNull())
      expect(view.queryByText(/could not be saved/)).toBeNull()
    })

    it('says the same in the preview and at the action before saving', async () => {
      answer({ preview: notFound('body.actions[1].merchantId'), save: { rule: savedRule } })
      const { view } = await renderSheet({ rule: withMissingMerchant })

      await waitFor(() => expect(view.getAllByText(chooseMerchant)).toHaveLength(2))
      expect(view.queryByText('The preview is not available right now.')).toBeNull()
    })

    it.each([
      ['en', 'Choose another category, or change the action.'],
      ['es', 'Elige otra categoría o cambia la acción.'],
      ['pt-PT', 'Escolhe outra categoria ou altera a ação.'],
      ['it', "Scegli un'altra categoria o cambia l'azione."],
      ['fr', 'Choisissez une autre catégorie ou modifiez l’action.'],
    ])('names a category in %s', async (language, message) => {
      answer({ preview: notFound('body.actions[0].categoryId'), save: { rule: savedRule } })
      const { view } = await renderSheet({ rule: savedRule, language })
      await waitFor(() => expect(view.getAllByText(message)).toHaveLength(2))
    })

    it.each([
      ['no path', undefined],
      ['an action of another type', 'body.actions[0].merchantId'],
      ['another property of the action', 'body.actions[1].categoryId'],
    ])('gives one general message for %s', async (_label, path) => {
      answer({ save: notFound(path) })
      const { view } = await renderSheet({ rule: withMissingMerchant })
      await fireEvent.changeText(view.getByLabelText('Name'), 'Bread and cakes')
      await fireEvent.press(view.getByTestId('rule-editor-save'))
      expect(await view.findByText("The rule could not be saved. Something in this rule wasn't found. Check its conditions and actions.")).toBeOnTheScreen()
    })

    it('says only that the rule could not be saved when an older server sends no code for it', async () => {
      const older = new ApiError('http', 400, { serverCode: 'bad_request' })
      answer({ preview: older, save: older })
      const { view } = await renderSheet({ rule: withMissingMerchant })
      expect(await view.findByText('The preview is not available right now.')).toBeOnTheScreen()
      await fireEvent.changeText(view.getByLabelText('Name'), 'Bread and cakes')
      await fireEvent.press(view.getByTestId('rule-editor-save'))
      expect(await view.findByText('The rule could not be saved.')).toBeOnTheScreen()
      expect(view.queryByText(/another|wasn't found/)).toBeNull()
    })
  })
})
