import { initMobileI18n } from '@/lib/i18n'

import { translateAssetType } from './asset-type'

describe('translateAssetType', () => {
  it.each([
    ['en', 'Savings certificate', 'Stock', 'Crypto', 'Other'],
    ['es', 'Certificado de ahorro', 'Acción', 'Cripto', 'Otros'],
    ['pt-PT', 'Certificado de Aforro', 'Ação', 'Cripto', 'Outros'],
    ['it', 'Certificato di risparmio', 'Azione', 'Cripto', 'Altro'],
    ['fr', 'Certificat d’épargne', 'Action', 'Crypto', 'Autre'],
    ['de', 'Sparzertifikat', 'Aktie', 'Krypto', 'Sonstiges'],
  ])('names the asset types in %s', async (language, certificate, stock, crypto, other) => {
    const i18n = await initMobileI18n(language)
    expect(translateAssetType('Savings Certificate', i18n.t)).toBe(certificate)
    expect(translateAssetType('Stock', i18n.t)).toBe(stock)
    expect(translateAssetType('Crypto', i18n.t)).toBe(crypto)
    expect(translateAssetType('Other', i18n.t)).toBe(other)
  })

  it('shows a type it does not know as the server sends it', async () => {
    const i18n = await initMobileI18n('pt-PT')
    expect(translateAssetType('Warrant', i18n.t)).toBe('Warrant')
    expect(translateAssetType('constructor', i18n.t)).toBe('constructor')
  })
})
