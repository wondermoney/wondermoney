import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { GenericCsvTemplatePanel } from './generic-csv-template-panel'

const mockRead = jest.fn()
const mockShareCsv = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 9, apiClient: { read: mockRead } } }) }))
jest.mock('@/features/reports/report-csv-export', () => ({ shareReportCsv: (...args: unknown[]) => mockShareCsv(...args) }))

async function renderPanel() {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><GenericCsvTemplatePanel /></I18nextProvider></QueryClientProvider>)
}

describe('GenericCsvTemplatePanel', () => {
  beforeEach(() => { mockShareCsv.mockReset(); mockRead.mockReset().mockResolvedValue({ transactionTypes: [{ transactionTypeKey: 3, name: 'PAYMENT' }] }) })

  it('lists the instance\'s type codes on request and shares a template that uses them', async () => {
    mockShareCsv.mockResolvedValue(undefined)
    const view = await renderPanel()
    await fireEvent.press(await view.findByRole('button', { name: 'Show type codes' }))
    expect(view.getByText('3')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Share template' }))
    expect(mockShareCsv).toHaveBeenCalledWith(expect.stringContaining('example-1,3,'), 'transactions-template.csv')
  })

  it('says when the template could not be shared', async () => {
    mockShareCsv.mockRejectedValue(new Error('no share sheet'))
    const view = await renderPanel()
    await fireEvent.press(view.getByRole('button', { name: 'Share template' }))
    expect(await view.findByRole('alert')).toBeOnTheScreen()
  })
})
