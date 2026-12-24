import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { TemplateEditorSheet } from './template-editor-sheet'
import type { TransactionTemplateDto } from './templates-contract'

const template: TransactionTemplateDto = {
  transactionTemplateKey: 4,
  name: 'Weekly groceries',
  direction: 'out',
  amount: 42.5,
  description: 'Saturday market',
  notes: null,
  position: 0,
  account: null,
  category: null,
  transactionMerchant: null,
}

const renderSheet = async ({ visible = true, current = null as TransactionTemplateDto | null, currency = null as string | null } = {}) => {
  const i18n = await initMobileI18n('en')
  const onSave = jest.fn()
  const onDelete = jest.fn()
  const onClose = jest.fn()
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <TemplateEditorSheet
        currency={currency}
        onClose={onClose}
        onDelete={current ? onDelete : undefined}
        onSave={onSave}
        pending={false}
        template={current}
        visible={visible}
      />
    </I18nextProvider>,
  )
  return { view, onSave, onDelete, onClose }
}

describe('template editor sheet', () => {
  it('saves a new template from its fields', async () => {
    const { view, onSave } = await renderSheet()

    await fireEvent.changeText(view.getByLabelText('Name'), 'Bus ticket')
    await fireEvent.changeText(view.getByLabelText('Amount'), '2.50')
    await fireEvent.press(view.getByRole('tab', { name: 'Money in' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))

    expect(onSave).toHaveBeenCalledWith({
      name: 'Bus ticket',
      direction: 'in',
      amount: 2.5,
      description: null,
      notes: null,
    })
  })

  it.each([[null, 33.33], ['JPY', 33], ['KWD', 33.333]])('saves a sum in the decimals of its account\'s currency (%s)', async (currency, expected) => {
    const { view, onSave } = await renderSheet({ current: template, currency })
    await fireEvent.changeText(view.getByLabelText('Amount'), '100/3')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount: expected }))
  })

  it('keeps the draft open during a write and allows dismissal after failure', async () => {
    const { view, onSave, onClose } = await renderSheet()
    let rejectSave!: (error: Error) => void
    onSave.mockImplementation(() => new Promise<void>((_resolve, reject) => { rejectSave = reject }))
    await fireEvent.changeText(view.getByLabelText('Name'), 'Bus ticket')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
    expect(onClose).not.toHaveBeenCalled()
    rejectSave(new Error('offline'))
    expect(await view.findByRole('alert')).toBeOnTheScreen()
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Bus ticket')
    await fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the saved fields and deletes the template', async () => {
    const { view, onDelete } = await renderSheet({ current: template })

    expect(view.getByLabelText('Name').props.value).toBe('Weekly groceries')
    expect(view.getByLabelText('Amount').props.value).toBe('42.5')

    await fireEvent.press(view.getByRole('button', { name: 'Delete template' }))

    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('keeps an amount with more than four decimal places from being rounded on save', async () => {
    const { view, onSave } = await renderSheet()
    await fireEvent.changeText(view.getByLabelText('Name'), 'Tiny amount')
    await fireEvent.changeText(view.getByLabelText('Amount'), '0.00001')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    expect(onSave).not.toHaveBeenCalled()

    await fireEvent.changeText(view.getByLabelText('Amount'), '0.0001')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount: 0.0001 }))
  })

  it('refuses a blank name', async () => {
    const { view, onSave } = await renderSheet()

    await fireEvent.press(view.getByRole('button', { name: 'Save' }))

    expect(onSave).not.toHaveBeenCalled()
    expect(view.getByText('Give the template a name.')).toBeTruthy()
  })
})
