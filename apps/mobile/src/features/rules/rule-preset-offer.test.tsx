import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { RulePresetOffer } from './rule-preset-offer'
import { presetRuleLine, type RulePresetPreview } from './rule-presets-contract'

const mockWrite = jest.fn()
const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))
const mockStorage = new Map<string, string>()
let mockOwner = 1
let mockMember = 3
let mockServer = 'https://one.example.invalid'
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: mockServer }) }))
jest.mock('@/features/household/use-household', () => ({
  useHousehold: () => ({ data: { viewerAppuserKey: mockMember, members: [{ appuserKey: mockOwner, role: 'owner' }, { appuserKey: mockMember, role: 'member' }] } }),
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStorage.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockStorage.set(key, value) },
}))
let mockRegion = 'PT'
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'fr-FR', regionCode: mockRegion }] }))

const summary = (code: string, ruleCount: number, installedCount = 0) => ({
  code, countries: ['PT'], language: 'pt', revision: 1, ruleCount, installedCount, installed: installedCount === ruleCount,
})

const out = { field: 'direction', operator: 'is', value: 'out' }
const preview: RulePresetPreview = {
  preset: summary('pt-PT', 2, 1),
  rules: [
    {
      name: 'Continente',
      conditions: [out, { field: 'description', operator: 'contains', value: 'Continente' }],
      actions: [{ type: 'set_category', category: { system: 'GROCERIES' } }, { type: 'set_merchant', merchant: 'Continente' }],
      status: 'installed',
    },
    {
      name: 'EDP Comercial',
      conditions: [out, { field: 'description', operator: 'contains', value: 'EDP Comercial' }],
      actions: [{ type: 'set_category', category: { system: 'ELECTRICITY' } }, { type: 'set_merchant', merchant: 'EDP' }],
      status: 'new',
    },
  ],
}

let list: { presets: ReturnType<typeof summary>[]; suggested: string | null }

const renderOffer = async (locale = 'en', onInstalled = jest.fn(), atLimit = false) => {
  const i18n = await initMobileI18n(locale)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <RulePresetOffer atLimit={atLimit} onInstalled={onInstalled} />
      </I18nextProvider>
    </QueryClientProvider>,
  )
}

describe('RulePresetOffer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockStorage.clear()
    mockOwner = 1
    mockMember = 3
    mockServer = 'https://one.example.invalid'
    mockRegion = 'PT'
    list = { presets: [summary('pt-PT', 2), summary('es-ES', 2)], suggested: 'pt-PT' }
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path.startsWith('/v1/rule/presets?') || endpoint.path === '/v1/rule/presets') return list
      if (endpoint.path === '/v1/rule/presets/pt-PT') return preview
      throw new Error(`unexpected read ${endpoint.path}`)
    })
    mockWrite.mockResolvedValue({ created: ['EDP Comercial'], skipped: ['Continente'] })
  })

  it('offers the preset for the app language and the phone’s region, without installing it', async () => {
    const view = await renderOffer()

    await waitFor(() => expect(view.getByText('Start with rules for Portugal')).toBeOnTheScreen())
    expect(mockRead.mock.calls[0]?.[0].path).toBe('/v1/rule/presets?language=en&region=PT')
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('sends the language without its own region, which the API would take for the country', async () => {
    mockRegion = 'FR'
    await renderOffer('pt-PT')

    await waitFor(() => expect(mockRead).toHaveBeenCalled())
    expect(mockRead.mock.calls[0]?.[0].path).toBe('/v1/rule/presets?language=pt&region=FR')
  })

  it('previews every rule with what it sets, then adds only the new ones on confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const onInstalled = jest.fn()
    const view = await renderOffer('en', onInstalled)

    await fireEvent.press(await view.findByRole('button', { name: 'See the rules' }))

    await waitFor(() => expect(view.getByText('EDP Comercial')).toBeOnTheScreen())
    expect(view.getByText('Description contains “EDP Comercial”')).toBeOnTheScreen()
    expect(view.getByText('Groceries · Merchant: Continente · Already added')).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: 'Add 1 rule' }))

    await waitFor(() => expect(alert).toHaveBeenCalledWith('1 rule added', undefined, [expect.objectContaining({ text: 'Done' })]))
    expect(onInstalled).not.toHaveBeenCalled()
    alert.mock.calls[0][2]?.[0].onPress?.()
    expect(onInstalled).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0]?.[0]).toMatchObject({ method: 'POST', path: '/v1/rule/presets/pt-PT/install' })
  })

  it.each([
    ['en', 'The rules could not be added.', 'A household can have up to 200 rules. Delete some, then try again.'],
    ['pt-PT', 'Não foi possível adicionar as regras.', 'Um agregado pode ter até 200 regras. Elimina algumas e tenta de novo.'],
    ['de', 'Die Regeln konnten nicht hinzugefügt werden.', 'Ein Haushalt kann bis zu 200 Regeln haben. Löschen Sie einige und versuchen Sie es dann erneut.'],
  ])('says in %s how many rules a household can have when these do not fit', async (locale, title, message) => {
    const alert = jest.spyOn(Alert, 'alert').mockClear().mockImplementation(() => undefined)
    mockWrite.mockRejectedValue(new ApiError('http', 400, { serverCode: 'rule_limit_reached', max: 200 }))
    const { t } = await initMobileI18n(locale)
    const onInstalled = jest.fn()
    const view = await renderOffer(locale, onInstalled)
    await fireEvent.press(await view.findByRole('button', { name: t('rulePresets.offer.preview') }))
    await fireEvent.press(await view.findByRole('button', { name: t('rulePresets.dialog.install', { count: 1 }) }))
    await waitFor(() => expect(alert).toHaveBeenCalledWith(title, message))
    expect(onInstalled).not.toHaveBeenCalled()
  })

  it('can retry a failed preview before installing the preset', async () => {
    const view = await renderOffer()
    const previewButton = await view.findByRole('button', { name: 'See the rules' })
    mockRead.mockRejectedValueOnce(new Error('Offline'))

    await fireEvent.press(previewButton)
    await fireEvent.press(await view.findByRole('button', { name: 'Retry' }))

    expect(await view.findByText('EDP Comercial')).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('still offers a set after one name matches and keeps all countries after dismissal', async () => {
    list = { presets: [summary('pt-PT', 3, 1), summary('de-DE', 5)], suggested: 'pt-PT' }
    const view = await renderOffer()
    expect(await view.findByText('Start with rules for Portugal')).toBeOnTheScreen()
    expect(view.getByText(/^2 rules recognize/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Not now' }))
    await fireEvent.press(view.getByRole('button', { name: 'Presets' }))
    expect(await view.findByText('Germany')).toBeOnTheScreen()
    await fireEvent.press(view.getByText('Portugal'))
    expect(await view.findByText('EDP Comercial')).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('can browse without an offer once installed or when no country matches', async () => {
    list = { presets: [summary('pt-PT', 2, 2)], suggested: 'pt-PT' }
    const installed = await renderOffer()
    await waitFor(() => expect(mockRead).toHaveBeenCalled())
    expect(installed.queryByText('Start with rules for Portugal')).not.toBeOnTheScreen()
    await waitFor(() => expect(installed.getByRole('button', { name: 'Presets' })).toBeEnabled())
    installed.unmount()

    list = { presets: [summary('pt-PT', 2)], suggested: null }
    const none = await renderOffer()
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))
    expect(none.queryByRole('button', { name: 'See the rules' })).not.toBeOnTheScreen()
    await waitFor(() => expect(none.getByRole('button', { name: 'Presets' })).toBeEnabled())
    await fireEvent.press(none.getByRole('button', { name: 'Presets' }))
    expect(await none.findByText('Portugal')).toBeOnTheScreen()
  })

  it('still previews the sets at the household limit but cannot install more rules', async () => {
    const view = await renderOffer('en', jest.fn(), true)
    await waitFor(() => expect(view.getByRole('button', { name: 'Presets' })).toBeEnabled())
    expect(view.queryByText('Start with rules for Portugal')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Presets' }))
    await fireEvent.press(await view.findByText('Portugal'))
    expect(await view.findByRole('button', { name: 'Add 1 rule' })).toBeDisabled()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('remembers Not now after reopening Rules and still lets the person browse that set', async () => {
    const view = await renderOffer()
    await fireEvent.press(await view.findByRole('button', { name: 'Not now' }))
    expect(view.queryByText('Start with rules for Portugal')).not.toBeOnTheScreen()
    await view.unmount()

    const reopened = await renderOffer()
    await waitFor(() => expect(reopened.getByRole('button', { name: 'Presets' })).toBeEnabled())
    await fireEvent.press(reopened.getByRole('button', { name: 'Presets' }))
    await fireEvent.press(await reopened.findByText('Portugal'))
    expect(await reopened.findByText('EDP Comercial')).toBeOnTheScreen()
    await fireEvent.press(reopened.getByRole('button', { name: 'Cancel' }))
    expect(reopened.queryByText('Start with rules for Portugal')).not.toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('keeps dismissals separate by country, member, household and server', async () => {
    const first = await renderOffer()
    await fireEvent.press(await first.findByRole('button', { name: 'Not now' }))
    await first.unmount()

    list.suggested = 'es-ES'
    const spain = await renderOffer()
    expect(await spain.findByText('Start with rules for Spain')).toBeOnTheScreen()
    await fireEvent.press(spain.getByRole('button', { name: 'Not now' }))
    await spain.unmount()

    list.suggested = 'pt-PT'
    for (const [owner, member, server] of [[2, 3, 'one'], [1, 4, 'one'], [1, 3, 'two']] as const) {
      mockOwner = owner
      mockMember = member
      mockServer = `https://${server}.example.invalid`
      const other = await renderOffer()
      expect(await other.findByText('Start with rules for Portugal')).toBeOnTheScreen()
      await other.unmount()
    }

    mockServer = 'https://one.example.invalid'
    const original = await renderOffer()
    await waitFor(() => expect(original.getByRole('button', { name: 'Presets' })).toBeEnabled())
    expect(original.queryByRole('button', { name: 'Not now' })).toBeNull()
  })
})

describe('presetRuleLine', () => {
  it('reads what a rule looks for, what it excludes and what it sets', () => {
    expect(presetRuleLine({
      name: 'Tesco',
      conditions: [out, { field: 'description', operator: 'contains', value: 'Tesco' }, { field: 'description', operator: 'not_contains', value: 'Bank' }],
      actions: [{ type: 'set_category', category: { system: 'GROCERIES' } }, { type: 'set_merchant', merchant: 'Tesco' }],
      status: 'new',
    })).toEqual({ name: 'Tesco', matches: ['Tesco'], excludes: ['Bank'], category: 'GROCERIES', merchant: 'Tesco', status: 'new' })
  })
})
