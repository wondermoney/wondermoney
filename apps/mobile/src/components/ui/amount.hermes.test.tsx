import { render } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { Amount } from './amount'

const palette = themeTokens.colors.light

// In a file of its own: formatters are kept once made, so one that an earlier test made with
// Node's `Intl` would hide the stand-in.
describe('Amount on Hermes', () => {
  it('formats like the rest of the app on a runtime without formatToParts or signDisplay (Hermes)', async () => {
    const original = Intl.NumberFormat
    const prototype = original.prototype
    const formatToParts = prototype.formatToParts
    const made: string[] = []
    // Hermes rejects options it doesn't implement; mimic that for signDisplay.
    const Strict = function (this: unknown, locale?: string | string[], options?: Intl.NumberFormatOptions) {
      if (options && 'signDisplay' in options) throw new RangeError('signDisplay is not supported')
      made.push(`${String(locale)} ${options?.currency ?? 'number'}`)
      return new original(locale, options)
    } as unknown as typeof Intl.NumberFormat
    Object.defineProperty(Strict, 'prototype', { value: prototype })
    Object.defineProperty(prototype, 'formatToParts', { value: undefined, configurable: true })
    Intl.NumberFormat = Strict
    try {
      const balance = await render(<Amount currency="EUR" locale="en" value={265000} />)
      expect(balance.getByLabelText('€265,000.00')).toBeTruthy()
      expect(StyleSheet.flatten(balance.getByText('€').props.style).color).toBe(palette.mutedForeground)

      const pt = await render(<Amount currency="EUR" locale="pt-PT" value={-1234.5} />)
      const ptLabel = pt.getByLabelText(/1.?234,50/).props.accessibilityLabel as string
      expect(ptLabel).toBe(new original('pt-PT', { style: 'currency', currency: 'EUR' }).format(-1234.5))

      // The app's Italian is `it`, which Intl formats as it-IT: "-1234,50 €".
      const it = await render(<Amount currency="EUR" locale="it" value={-1234.5} />)
      const itLabel = it.getByLabelText(/1.?234,50/).props.accessibilityLabel as string
      expect(itLabel).toBe(new original('it-IT', { style: 'currency', currency: 'EUR' }).format(-1234.5))

      // French groups with a narrow no-break space: "-1 234,50 €".
      const fr = await render(<Amount currency="EUR" locale="fr" value={-1234.5} />)
      const frLabel = fr.getByLabelText(/1.?234,50/).props.accessibilityLabel as string
      expect(frLabel).toBe(new original('fr-FR', { style: 'currency', currency: 'EUR' }).format(-1234.5))

      const de = await render(<Amount currency="EUR" locale="de" value={-1234.5} />)
      const deLabel = de.getByLabelText(/1.234,50/).props.accessibilityLabel as string
      expect(deLabel).toBe('-1.234,50\u00a0€')

      const delta = await render(<Amount currency="USD" delta locale="en" value={42} />)
      expect(delta.getByLabelText('+$42.00')).toBeTruthy()
      // Every figure above came from the stand-in, none from a formatter kept from before.
      expect(made).toEqual(expect.arrayContaining(['en EUR', 'pt-PT EUR', 'it EUR', 'fr EUR', 'de EUR', 'en USD']))
    } finally {
      Intl.NumberFormat = original
      Object.defineProperty(prototype, 'formatToParts', { value: formatToParts, configurable: true })
    }
  })
})
