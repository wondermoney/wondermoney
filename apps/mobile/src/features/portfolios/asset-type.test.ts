import { initMobileI18n } from '@/lib/i18n'

import { translateAssetType } from './asset-type'

describe('translateAssetType', () => {
  it.each([
    ['en', 'Savings certificate', 'Stock'],
    ['es', 'Certificado de ahorro', 'Acción'],
    ['pt-PT', 'Certificado de Aforro', 'Ação'],
    ['it', 'Certificato di risparmio', 'Azione'],
  ])('names the asset types in %s', async (language, certificate, stock) => {
    const i18n = await initMobileI18n(language)
    expect(translateAssetType('Savings Certificate', i18n.t)).toBe(certificate)
    expect(translateAssetType('Stock', i18n.t)).toBe(stock)
  })

  it('shows a type it does not know as the server sends it', async () => {
    const i18n = await initMobileI18n('pt-PT')
    expect(translateAssetType('Crypto', i18n.t)).toBe('Crypto')
    expect(translateAssetType('constructor', i18n.t)).toBe('constructor')
  })
})
