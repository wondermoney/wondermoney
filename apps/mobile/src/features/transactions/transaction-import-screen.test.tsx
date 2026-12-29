import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { TransactionImportScreen, type TransactionImportScreenProps } from './transaction-import-screen'

const accounts = [{ id: 7, name: 'Daily account' }, { id: 8, name: 'Savings' }]

async function renderScreen(state: TransactionImportScreenProps['state'], overrides: Partial<TransactionImportScreenProps> = {}, translations?: Awaited<ReturnType<typeof initMobileI18n>>) {
  const i18n = translations ?? await initMobileI18n('en')
  const props: TransactionImportScreenProps = {
    state,
    accounts,
    accountsLoading: false,
    selectedAccountId: null,
    formatUnknown: false,
    pdfOnWeb: false,
    onSelectAccount: jest.fn(),
    onPickFile: jest.fn(),
    onReset: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><TransactionImportScreen {...props} /></I18nextProvider>)
  return { view, props }
}

let mockInbox: string | null = null
const mockOpenUrl = jest.fn()
jest.mock('expo-linking', () => ({ openURL: (url: string) => mockOpenUrl(url) }))
jest.mock('@/lib/server/use-instance', () => ({ useSupportEmail: () => mockInbox }))

describe('TransactionImportScreen', () => {
  beforeEach(() => { mockInbox = null; mockOpenUrl.mockReset() })

  it('offers CSV guidance and sends only the format to the mail app on request', async () => {
    mockInbox = 'help@example.test'
    const { view } = await renderScreen({ phase: 'error', reason: 'unreadable' }, { pdfOnWeb: true })
    expect(view.getByText(/decimal separator/)).toBeOnTheScreen()
    expect(view.getByText(/PDF statement on the web/)).toBeOnTheScreen()
    expect(mockOpenUrl).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Ask for help' }))
    expect(decodeURIComponent(mockOpenUrl.mock.calls[0][0])).toBe('mailto:help@example.test?subject=Import help – Bank CSV')
  })

  it('keeps help local without an inbox or PDF support', async () => {
    const { view } = await renderScreen({ phase: 'error', reason: 'unsupported-type' })
    expect(view.queryByText('Ask for help')).toBeNull()
    expect(view.queryByText(/PDF statement on the web/)).toBeNull()
    expect(view.getByText(/decimal separator/)).toBeOnTheScreen()
  })

  it('lists accounts, disables choose-file until one is selected, and selects on press', async () => {
    const onSelectAccount = jest.fn()
    const { view } = await renderScreen({ phase: 'idle' }, { onSelectAccount })
    expect(view.getByRole('button', { name: 'Choose file' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Account, Choose an account' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Daily account' }))
    expect(onSelectAccount).toHaveBeenCalledWith(7)
  })

  it('enables choose-file once an account is selected and invokes onPickFile', async () => {
    const onPickFile = jest.fn()
    const { view } = await renderScreen({ phase: 'idle' }, { selectedAccountId: 7, onPickFile })
    const button = view.getByRole('button', { name: 'Choose file' })
    expect(button).not.toBeDisabled()
    await fireEvent.press(button)
    expect(onPickFile).toHaveBeenCalled()
  })

  it('shows a loading indicator while accounts are loading', async () => {
    const { view } = await renderScreen({ phase: 'idle' }, { accountsLoading: true, accounts: [] })
    expect(view.getByRole('progressbar', { name: undefined })).toBeOnTheScreen()
    expect(view.getByText('Loading accounts')).toBeOnTheScreen()
  })

  it('shows a no-accounts message when there is nothing to import into', async () => {
    const { view } = await renderScreen({ phase: 'idle' }, { accounts: [] })
    expect(view.getByText('No accounts are available to import into')).toBeOnTheScreen()
  })

  it.each(['uploading', 'reading', 'starting'] as const)('announces the %s phase and disables back', async (phase) => {
    const { view } = await renderScreen({ phase })
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back' })).toBeDisabled()
  })

  it('says which statement exports it takes, Excel included', async () => {
    const { view } = await renderScreen({ phase: 'idle' }, { selectedAccountId: 7 })
    expect(view.getByText(/as CSV, Excel, OFX, QFX, QIF or CAMT.053 XML/)).toBeOnTheScreen()
  })

  it.each(['en', 'es', 'fr', 'it', 'pt-PT'] as const)('refuses a file it cannot import by naming the types it takes, and sends a PDF to the web only where it works (%s)', async (locale) => {
    const types = ['.csv', '.xls', '.xlsx', '.ofx', '.qfx', '.qif', '.xml']
    const i18n = await initMobileI18n(locale)
    const messageOf = async (reason: 'pdf' | 'unsupported-type', pdfOnWeb: boolean) => {
      const { view } = await renderScreen({ phase: 'error', reason }, { pdfOnWeb }, i18n)
      const message = String(view.getByRole('alert').props.accessibilityLabel ?? view.getByText(/\.csv/).props.children)
      await view.unmount()
      return message
    }
    const other = await messageOf('unsupported-type', true)
    const pdf = await messageOf('pdf', false)
    const pdfOnWeb = await messageOf('pdf', true)
    for (const message of [other, pdf, pdfOnWeb]) for (const type of types) expect(message).toContain(type)
    expect(pdfOnWeb).toMatch(/\bweb\b/)
    expect(pdf).not.toMatch(/\bweb\b/)
    expect(other).not.toMatch(/\bweb\b/)
  })

  it('shows a safe message and no file picker for a format this build does not know', async () => {
    const { view } = await renderScreen({ phase: 'idle' }, { selectedAccountId: 7, formatUnknown: true })
    expect(view.getByRole('alert')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Choose file' })).toBeDisabled()
  })

  it('keeps the file picker off while it looks for an unfinished import', async () => {
    const { view } = await renderScreen({ phase: 'idle' }, { selectedAccountId: 7, checkingResume: true })
    expect(view.getByRole('button', { name: 'Choose file' })).toBeDisabled()
  })

  it('shows a failure reason and retries via onReset', async () => {
    const onReset = jest.fn()
    const { view } = await renderScreen({ phase: 'error', reason: 'unsupported-bank' }, { onReset })
    expect(view.getByText('This bank format is not supported yet.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Try again' }))
    expect(onReset).toHaveBeenCalled()
  })
})
