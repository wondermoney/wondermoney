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

  it.each([['€252,417.87'], ['1\u00a0234,56\u00a0€'], ['-€3.20'], ['+71.3%']])('stays on one line as text (%s)', async (figure) => {
    const view = await render(<Text variant="amount">{figure}</Text>)
    expect(view.getByText(figure).props).toMatchObject(FITS)
  })

  it.each([['277 months'], ['https://money.example.org:3001'], ['AB'], ['€1.00 / €2.00']])('leaves other text to wrap (%s)', async (text) => {
    const view = await render(<Text variant="amount">{text}</Text>)
    expect(view.getByText(text).props.numberOfLines).toBeUndefined()
  })

  it('puts two figures on two lines, never one figure on two', async () => {
    const view = await render(<StatValue>+€8,252.44 · +12.5%</StatValue>)
    expect(view.getByText('+€8,252.44\u00a0·').props).toMatchObject(FITS)
    expect(view.getByText('+12.5%').props).toMatchObject(FITS)
  })
})
