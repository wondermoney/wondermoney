import { labelValue } from './label-value'

describe('labelValue', () => {
  it('sets a narrow no-break space before the colon in French only', () => {
    expect(labelValue('Progression', '40 %', 'fr')).toBe('Progression\u202f: 40 %')
    expect(labelValue('Progress', '40%', 'en')).toBe('Progress: 40%')
    expect(labelValue('Fortschritt', '40\u00a0%', 'de')).toBe('Fortschritt: 40\u00a0%')
    expect(labelValue('Progresso', '40%', 'pt-PT')).toBe('Progresso: 40%')
  })
})
