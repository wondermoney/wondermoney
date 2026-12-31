import { fireEvent, type render } from '@testing-library/react-native'

/** The API's currencies, named in English as it names them, and enough of them for the picker to have a search. */
export const serverCurrencies = [
  { currencyKey: 151, code: 'EUR', description: 'Euro' },
  { currencyKey: 152, code: 'USD', description: 'United States dollar' },
  { currencyKey: 153, code: 'GBP', description: 'Pound sterling' },
  { currencyKey: 154, code: 'CHF', description: 'Swiss franc' },
  { currencyKey: 155, code: 'CZK', description: 'Czech koruna' },
  { currencyKey: 156, code: 'JPY', description: 'Japanese yen' },
  { currencyKey: 157, code: 'SEK', description: 'Swedish krona/kronor' },
  { currencyKey: 158, code: 'NOK', description: 'Norwegian krone' },
  { currencyKey: 159, code: 'DKK', description: 'Danish krone' },
  { currencyKey: 160, code: 'BRL', description: 'Brazilian real' },
]

/**
 * Finds the Swiss franc in a currency picker of a screen in Portuguese, typed without its accent,
 * and chooses it. Returns what the picker calls it.
 */
export async function chooseSwissFranc(view: Awaited<ReturnType<typeof render>>, field: RegExp): Promise<string> {
  const name = 'CHF · Franco suíço'
  await fireEvent.press(view.getByRole('button', { name: field }))
  await fireEvent.changeText(view.getByLabelText(/^Pesquisar /), 'franco suico')
  expect(view.getAllByRole('radio')).toHaveLength(1)
  await fireEvent.press(view.getByRole('radio', { name }))
  return name
}
