import { initMobileI18n } from '@/lib/i18n'

import { formatCategoryName, systemCategoryKey, translateCategoryName } from './category-name'

describe('formatCategoryName', () => {
  it('brings a shouted category back to sentence case', () => {
    expect(formatCategoryName('HOUSING')).toBe('Housing')
    expect(formatCategoryName('FOOD & DRINK')).toBe('Food & Drink')
  })

  it('leaves names the API already sends in sentence case alone', () => {
    expect(formatCategoryName('Groceries')).toBe('Groceries')
    expect(formatCategoryName('Cafe, Restaurants & Bars')).toBe('Cafe, Restaurants & Bars')
  })

  it('leaves short all-caps words as the acronyms they are', () => {
    expect(formatCategoryName('ETF')).toBe('ETF')
    expect(formatCategoryName('IVA')).toBe('IVA')
    expect(formatCategoryName('TV, Phone & Internet')).toBe('TV, Phone & Internet')
  })

  it('turns a raw API key into something readable', () => {
    // The reports endpoints return the key rather than a display name.
    expect(formatCategoryName('RENT_MORTGAGE')).toBe('Rent Mortgage')
    expect(formatCategoryName('CAFE_RESTAURANTS_BARS')).toBe('Cafe Restaurants Bars')
    expect(formatCategoryName('TV_PHONE_INTERNET')).toBe('TV Phone Internet')
  })

  it('does not mistake a joining word for an acronym', () => {
    expect(formatCategoryName('HOBBIES_AND_LEISURE')).toBe('Hobbies and Leisure')
    expect(formatCategoryName('BANK_OF_PORTUGAL')).toBe('Bank of Portugal')
    // Still an acronym, still left alone.
    expect(formatCategoryName('TV_PHONE_INTERNET')).toBe('TV Phone Internet')
  })

  it('preserves the separators it splits on', () => {
    expect(formatCategoryName('RENT & MORTGAGE')).toBe('Rent & Mortgage')
    expect(formatCategoryName('HEALTH/WELLNESS')).toBe('Health/Wellness')
  })
})

describe('translateCategoryName', () => {
  it('shows a system category in the person\'s language', async () => {
    const pt = await initMobileI18n('pt-PT')
    expect(translateCategoryName('DEPENDENTS', pt.t)).toBe('Dependentes')
    expect(translateCategoryName('STREAMING_SERVICES', pt.t)).toBe('Serviços de streaming')
    expect(translateCategoryName('HOBBIES_AND_LEISURE', pt.t)).toBe('Passatempos e lazer')
    expect(translateCategoryName('GYM_AND_SPORTS', pt.t)).toBe('Ginásio e desportos')
    const es = await initMobileI18n('es')
    expect(translateCategoryName('FOOD', es.t)).toBe('Alimentación')
    const it = await initMobileI18n('it')
    expect(translateCategoryName('STREAMING_SERVICES', it.t)).toBe('Servizi di streaming')
    const fr = await initMobileI18n('fr')
    expect(translateCategoryName('STREAMING_SERVICES', fr.t)).toBe('Services de streaming')
    const de = await initMobileI18n('de')
    expect(translateCategoryName('GYM_AND_SPORTS', de.t)).toBe('Fitness und Sport')
    const en = await initMobileI18n('en')
    expect(translateCategoryName('GYM_AND_SPORTS', en.t)).toBe('Gym & Sports')
  })

  it('translates each side of a main category and subcategory', async () => {
    const pt = await initMobileI18n('pt-PT')
    expect(translateCategoryName('FOOD / GROCERIES', pt.t)).toBe('Alimentação / Mercearia')
    expect(translateCategoryName('FOOD / Padaria do bairro', pt.t)).toBe('Alimentação / Padaria do bairro')
  })

  it('keeps a person\'s own category name', async () => {
    const pt = await initMobileI18n('pt-PT')
    // Named like a system category, but not stored as a key: it is theirs.
    expect(translateCategoryName('Food', pt.t)).toBe('Food')
    expect(translateCategoryName('Ginásio da Ana', pt.t)).toBe('Ginásio da Ana')
    expect(translateCategoryName('My GROCERIES', pt.t)).toBe('My GROCERIES')
    // All caps without a translation: only brought down from all caps, acronyms kept.
    expect(translateCategoryName('PADEL', pt.t)).toBe('Padel')
    expect(translateCategoryName('IRS', pt.t)).toBe('IRS')
  })

  it('reads the key the translations are under', () => {
    expect(systemCategoryKey('CAFE_RESTAURANTS_BARS')).toBe('cafe-restaurants-bars')
    expect(systemCategoryKey(' Rent & Mortgage ')).toBe('rent-mortgage')
  })
})
