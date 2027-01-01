import { matchesSearch } from './search-text'

describe('matchesSearch', () => {
  const texts = ['CHF · Franco suíço', 'Swiss franc']

  it.each(['chf', 'suíço', 'suico', 'SUÍÇO', 'swiss', '  franc  swi ', ''])('finds an option by "%s"', (query) => {
    expect(matchesSearch(query, texts)).toBe(true)
  })

  it('needs every word typed', () => {
    expect(matchesSearch('franco belga', texts)).toBe(false)
  })

  it('reads a stroke through a letter as the letter', () => {
    expect(matchesSearch('zloty', ['Polnischer Złoty'])).toBe(true)
    expect(matchesSearch('złoty', ['Polish zloty'])).toBe(true)
  })
})
