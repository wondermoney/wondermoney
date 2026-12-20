import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { PortfolioSettingsScreen, type PortfolioSettingsModel } from './portfolio-settings-screen'

it('keeps unsaved settings and leaves fields changed by a background refresh out of the save', async () => {
  const i18n = await initMobileI18n('en')
  const onSave = jest.fn()
  const original: PortfolioSettingsModel = {
    id: 7, name: 'Investments', description: 'Old description', currency: 'EUR',
    benchmarkSymbol: null, excluded: false, targetAllocation: null, accountLink: null,
  }
  const screen = (model: PortfolioSettingsModel) => (
    <I18nextProvider i18n={i18n}>
      <PortfolioSettingsScreen
        model={model}
        pending={false}
        failure={null}
        unknownPayload={null}
        reconciling={false}
        reconciliation={null}
        onBack={jest.fn()}
        onSave={onSave}
        onReconcile={jest.fn()}
        onAcknowledgeReconciliation={jest.fn()}
        onDismissApplied={jest.fn()}
      />
    </I18nextProvider>
  )
  const view = await render(screen(original))
  await fireEvent.changeText(view.getByLabelText('Portfolio name'), 'Long-term investments')
  await view.rerender(screen({ ...original, description: 'New description' }))
  expect(view.getByLabelText('Portfolio name')).toHaveDisplayValue('Long-term investments')
  await fireEvent.press(view.getByRole('button', { name: 'Review changes' }))
  await fireEvent.press(view.getByRole('button', { name: 'Confirm changes' }))
  expect(onSave).toHaveBeenCalledWith({ name: 'Long-term investments' })
})
