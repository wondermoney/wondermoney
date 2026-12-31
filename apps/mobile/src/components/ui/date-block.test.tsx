import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { DateBlock } from './date-block'

describe('DateBlock', () => {
  it.each([['en', 'Oct 2026'], ['pt-PT', 'out. 2026'], ['es', 'oct 2026'], ['it', 'ott 2026'], ['fr', 'oct. 2026'], ['de', 'Okt 2026']])('names the month beside the year in %s', async (language, expected) => {
    const i18n = await initMobileI18n(language)
    const view = await render(<I18nextProvider i18n={i18n}><DateBlock date={new Date(2026, 9, 1)} withYear /></I18nextProvider>)
    expect(view.getByText(expected)).toBeOnTheScreen()
  })
})
