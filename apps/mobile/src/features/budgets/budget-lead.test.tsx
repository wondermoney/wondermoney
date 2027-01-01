import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { BudgetLead } from './budget-lead'

const renderLead = async (figures: { planned: number; available: number; spent: number }) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><BudgetLead {...figures} currency="EUR" locale="en" name="January" /></I18nextProvider>)
}

describe('the caption under a budget\'s bar', () => {
  it.each([
    [{ planned: 50, available: 0, spent: 0 }, 'Nothing available'],
    [{ planned: 50, available: -10, spent: 0 }, 'Nothing available'],
    [{ planned: 0, available: 0, spent: 0 }, 'Nothing planned'],
    [{ planned: 0, available: -10, spent: 0 }, 'Nothing planned'],
  ])('tells a month without a plan from one whose money was taken out: %o', async (figures, caption) => {
    expect((await renderLead(figures)).getByText(caption)).toBeOnTheScreen()
  })

  it.each([
    [{ planned: 50, available: 450, spent: 90 }, '20% of the available amount spent'],
    [{ planned: 50, available: 20, spent: 5 }, '25% of the available amount spent'],
    [{ planned: 50, available: 50, spent: 10 }, '20% of the plan spent'],
    [{ planned: 0.3, available: 0.1 + 0.2, spent: 0.15 }, '50% of the plan spent'],
  ])('names what the share is of: %o', async (figures, caption) => {
    expect((await renderLead(figures)).getByText(caption)).toBeOnTheScreen()
  })
})
