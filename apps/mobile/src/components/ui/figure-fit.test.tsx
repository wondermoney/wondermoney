import { render } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { Amount } from './amount'
import { LeadStat } from './lead-stats'
import { StatValue } from './stat'
import { Text } from './text'

async function renderLocalised(node: ReactElement) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

/** One line, shrinking to its column, and still following the system font size. */
const FITS = { adjustsFontSizeToFit: true, allowFontScaling: true, numberOfLines: 1 }

describe('a figure in a narrow column', () => {
  it.each([[false], [true]])('stays on one line as an Amount (split: %s)', async (split) => {
    const view = await renderLocalised(<Amount currency="EUR" locale="en" size="amountLarge" split={split} value={252417.87} />)
    expect(view.getByLabelText('€252,417.87').props).toMatchObject(FITS)
  })

  it('stays on one line in a lead cell', async () => {
    const view = await renderLocalised(<LeadStat currency="EUR" label="You own" locale="en" value={252417.87} />)
    expect(view.getByLabelText('€252,417.87', { includeHiddenElements: true }).props).toMatchObject(FITS)
  })

  it.each([
    ['€252,417.87'], ['-€3.20'], ['\u2212€3.20'], ['+71.3%'], ['71,3\u00a0%'], ['1,000'], ['0'], ['277'],
    ['•••••'], ['€•••••'], ['•••••\u00a0€'], ['CHF\u00a0•••••'], ['€1.2M'], ['1,2\u00a0Mln\u00a0€'],
  ])('stays on one line as text (%s)', async (figure) => {
    const view = await render(<Text variant="amount">{figure}</Text>)
    expect(view.getByText(figure).props).toMatchObject(FITS)
  })

  it.each(['en', 'es', 'pt-PT', 'it', 'fr', 'de'].flatMap((locale) => ['EUR', 'USD', 'BRL', 'CHF', 'KWD'].map((currency) => [locale, currency] as const)))('stays on one line in %s with %s', async (locale, currency) => {
    for (const notation of ['standard', 'compact'] as const) {
      const figure = new Intl.NumberFormat(locale, { currency, notation, style: 'currency' }).format(-1234567.89)
      const view = await render(<Text variant="amount">{figure}</Text>)
      expect(view.getByText(figure, { normalizer: (value) => value }).props).toMatchObject(FITS)
      await view.unmount()
    }
  })

  it.each([
    ['a two-factor setup key', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSW'],
    ['a UUID', '3f2504e0-4f89-41d3-9a0c-0305e82c3301'],
    ['an IBAN', 'PT50000201231234567890154'],
    ['a grouped IBAN', 'PT50 0002 0123 1234 5678 9015 4'],
    ['a recovery code', '12345-67890'],
    ['a date', '2026-12-25'],
    ['a duration', '277 months'],
    ['an address', 'https://money.example.org:3001'],
    ['letters', 'AB'],
    ['two amounts', '€1.00 / €2.00'],
  ])('leaves %s to wrap', async (_name, text) => {
    const view = await render(<Text variant="amount">{text}</Text>)
    expect(view.getByText(text).props.numberOfLines).toBeUndefined()
    expect(view.getByText(text).props.adjustsFontSizeToFit).toBeUndefined()
  })

  it('puts two figures on two lines, never one figure on two', async () => {
    const view = await render(<StatValue>+€8,252.44 · +12.5%</StatValue>)
    expect(view.getByText('+€8,252.44\u00a0·').props).toMatchObject(FITS)
    expect(view.getByText('+12.5%').props).toMatchObject(FITS)
  })
})
