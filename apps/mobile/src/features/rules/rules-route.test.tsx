import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { RulesRoute } from './rules-route'

jest.mock('expo-router', () => ({ useRouter: () => ({}) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({}) }))
jest.mock('./rule-editor-sheet', () => ({ RuleEditorSheet: () => null }))
jest.mock('./rule-preset-offer', () => ({ RulePresetOffer: () => null }))
jest.mock('./use-rules', () => ({
  useDeleteRule: () => ({}),
  useSetRuleActive: () => ({}),
  useRules: () => ({ data: { rules: [{
    ruleKey: 2, name: 'Large purchases', match: 'all', active: true, position: 0,
    conditions: [{ field: 'amount', operator: 'between', min: 321.45, max: 654.77 }],
    actions: [{ type: 'mark_reviewed' }],
  }] } }),
}))

it('masks the saved amount thresholds in list summaries and accessibility labels', async () => {
  const i18n = await initMobileI18n('en')
  const view = await render(
    <PrivacyModeProvider>
      <I18nextProvider i18n={i18n}><RulesRoute /></I18nextProvider>
    </PrivacyModeProvider>,
  )
  expect(await view.findByText('Large purchases')).toBeOnTheScreen()
  expect(renderedText(view.toJSON())).not.toMatch(/321[.]45|654[.]77/)
  expect(renderedText(view.toJSON())).toContain('•••••')
})
