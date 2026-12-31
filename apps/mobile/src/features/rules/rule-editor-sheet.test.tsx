import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { RuleEditorSheet } from './rule-editor-sheet'
import { ruleSchema } from './rules-contract'
import { seedRuleFromTransaction } from './rules-view-model'
import { rulesKey } from './use-rules'

const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: jest.fn(), write: mockWrite } }, blockAccess: jest.fn() }),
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

const renderSheet = async (props: { language?: string; rule?: ReturnType<typeof ruleSchema.parse> | null; seed?: ReturnType<typeof seedRuleFromTransaction> | null; onSaved?: (rule: unknown) => void }) => {
  const i18n = await initMobileI18n(props.language ?? 'en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <RuleEditorSheet
          categories={[{ id: 9, name: 'Groceries' }]}
          onClose={jest.fn()}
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

describe('RuleEditorSheet', () => {
  beforeEach(() => jest.clearAllMocks())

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

  it('pre-fills a rule from a transaction, shows the preview count and saves only the supported fields', async () => {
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
    })

    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedRule))
    expect(bodyOf('/v1/rule')).toEqual({
      name: 'Corner shop',
      match: 'all',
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
    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(bodyOf('/v1/rule/11')).toMatchObject({ conditions: rule.conditions }))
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
    const { view } = await renderSheet({ rule })

    await fireEvent.press(view.getByTestId('rule-editor-save'))
    await waitFor(() => expect(bodyOf('/v1/rule/4')).toBeDefined())
    expect(bodyOf('/v1/rule/4')).toEqual({
      name: 'Corner shop',
      match: 'all',
      conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'CARD' }],
      actions: [{ type: 'set_merchant', merchantId: 5 }],
    })
  })

  it('opens a rule outside the subset read-only, with no way to save it', async () => {
    const rule = ruleSchema.parse({
      ...savedRule,
      conditions: [{ field: 'account', operator: 'in', values: [1] }],
    })
    const { view } = await renderSheet({ rule })

    expect(view.getByText("This rule can't be edited here")).toBeOnTheScreen()
    expect(view.getByText("It uses fields the app doesn't edit yet. Open the web app to change it.")).toBeOnTheScreen()
    expect(view.queryByTestId('rule-editor-save')).toBeNull()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('does not call the API for an incomplete rule and says what is missing', async () => {
    const { view } = await renderSheet({
      seed: seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: null }),
    })

    await fireEvent.press(view.getByTestId('rule-editor-save'))

    expect(view.getByText('Choose a category.')).toBeOnTheScreen()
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

    it('keeps the message while another row changes, until a newer preview answers', async () => {
      answer({ save: notFound('body.actions[1].merchantId') })
      const { view } = await renderSheet({ rule: withMissingMerchant })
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
      await fireEvent.press(view.getByTestId('rule-editor-save'))
      expect(await view.findByText("The rule could not be saved. Something in this rule wasn't found. Check its conditions and actions.")).toBeOnTheScreen()
    })

    it('says only that the rule could not be saved when an older server sends no code for it', async () => {
      const older = new ApiError('http', 400, { serverCode: 'bad_request' })
      answer({ preview: older, save: older })
      const { view } = await renderSheet({ rule: withMissingMerchant })
      expect(await view.findByText('The preview is not available right now.')).toBeOnTheScreen()
      await fireEvent.press(view.getByTestId('rule-editor-save'))
      expect(await view.findByText('The rule could not be saved.')).toBeOnTheScreen()
      expect(view.queryByText(/another|wasn't found/)).toBeNull()
    })
  })
})
