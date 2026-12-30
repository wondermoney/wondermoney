import { fireEvent, render } from '@testing-library/react-native'
import { useState, type ComponentProps } from 'react'
import { I18nextProvider } from 'react-i18next'

import { TextField } from '@/features/transactions/form-field'
import { parseAmountInput } from '@/lib/formatters/decimal-input'
import { initMobileI18n } from '@/lib/i18n'

import { AmountEntry } from './amount-entry'
import { FormTextRow } from './form-row'

const NOTES = {
  'pt-PT': 'Lido como 1500. Usa a vírgula para os decimais.',
  es: 'Se lee como 1500. Usa la coma para los decimales.',
  it: 'Letto come 1500. Usa la virgola per i decimali.',
  fr: 'Lu comme 1500. Utilisez la virgule pour les décimales.',
  de: 'Wird als 1500 gelesen. Dezimalstellen trennen Sie mit einem Komma ab.',
}

function Field({ kind, locale, ...props }: { kind: 'entry' | 'row' | 'field'; locale: string } & Partial<ComponentProps<typeof FormTextRow>>) {
  const [value, setValue] = useState('')
  if (kind === 'entry') return <AmountEntry accessibilityLabel="amount" allowExpressions currency="EUR" locale={locale} onChangeText={setValue} value={value} />
  if (kind === 'row') return <FormTextRow keyboardType="decimal-pad" label="amount" onChangeText={setValue} value={value} {...props} />
  return <TextField keyboardType="decimal-pad" label="amount" onChangeText={setValue} value={value} />
}

async function type(text: string, locale: string, kind: 'entry' | 'row' | 'field' = 'row', props: Partial<ComponentProps<typeof FormTextRow>> = {}) {
  const i18n = await initMobileI18n(locale)
  const view = await render(<I18nextProvider i18n={i18n}><Field kind={kind} locale={locale} {...props} /></I18nextProvider>)
  await fireEvent.changeText(view.getByLabelText('amount'), text)
  return view
}

describe('an amount whose lone full stop is read as thousands', () => {
  it.each(Object.entries(NOTES).flatMap(([locale, note]) => (['entry', 'row', 'field'] as const).map((kind) => [locale, kind, note] as const)))(
    'says how it was read (%s, %s)',
    async (locale, kind, note) => {
      const view = await type('1.500', locale, kind)
      expect(view.getByText(note)).toBeOnTheScreen()
      // The reading itself stays as it was.
      expect(parseAmountInput('1.500', locale, 'EUR')).toBe('1500')
    },
  )

  it.each(['1,500', '1500', '1.50', '1.500,00', '1.500.000', '15.0', ''])('says nothing about %j, which has one reading', async (text) => {
    const view = await type(text, 'pt-PT')
    expect(view.queryByText(/Lido como/)).toBeNull()
  })

  it('says nothing in English, where the full stop is the decimal one', async () => {
    const view = await type('1.500', 'en')
    expect(view.queryByText(/Read as/)).toBeNull()
  })

  it('says nothing on a field that takes text', async () => {
    const view = await type('1.500', 'pt-PT', 'row', { keyboardType: 'default' })
    expect(view.queryByText(/Lido como/)).toBeNull()
  })

  it('shows beside the error a misread amount may cause', async () => {
    const view = await type('1.500', 'pt-PT', 'row', { error: 'Acima do total' })
    expect(view.getByText('Acima do total')).toBeOnTheScreen()
    expect(view.getByText(NOTES['pt-PT'])).toBeOnTheScreen()
  })
})
