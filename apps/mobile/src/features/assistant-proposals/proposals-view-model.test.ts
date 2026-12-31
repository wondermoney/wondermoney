import { initMobileI18n } from '@/lib/i18n'

import type { ProposalDto } from './proposals-contract'
import { mapProposal } from './proposals-view-model'

const categorize = (before: string | null, after: string): ProposalDto => ({
  id: 3,
  kind: 'categorize_transactions',
  source: 'mcp',
  status: 'pending',
  summary: `Categorize 2 transactions as ${after}`,
  createdAt: '2026-11-08T10:00:00.000Z',
  expiresAt: '2026-11-15T10:00:00.000Z',
  decidedAt: null,
  failureReason: null,
  changes: [
    { transactionId: 1, description: 'Corner shop', transactionDate: '2026-11-08', field: 'category', before, after },
    { transactionId: 2, description: 'Climbing gym', transactionDate: '2026-11-07', field: 'category', before: null, after },
  ],
  unavailableCount: 0,
})

describe('pending change presentation', () => {
  it.each([
    ['pt-PT', 'Passatempos e lazer', 'Ginásio e desportos'],
    ['es', 'Aficiones y ocio', 'Gimnasio y deporte'],
    ['it', 'Hobby e tempo libero', 'Palestra e sport'],
    ['fr', 'Passe-temps et loisirs', 'Sport et salles de sport'],
    ['de', 'Hobbys und Freizeit', 'Fitness und Sport'],
    ['en', 'Hobbies & Leisure', 'Gym & Sports'],
  ])('names system categories in %s, in the title and the diff', async (locale, hobbies, gym) => {
    const i18n = await initMobileI18n(locale)
    const item = mapProposal(categorize('HOBBIES_AND_LEISURE', 'GYM_AND_SPORTS'), i18n.t, locale)
    expect(item.title).toBe(i18n.t('pendingChanges.title.categorize', { category: gym, count: 2 }))
    expect(item.title).toContain(gym)
    expect(item.rows[0]).toMatchObject({ before: hobbies, after: gym })
  })

  it('keeps the name of a person\'s own category', async () => {
    const i18n = await initMobileI18n('pt-PT')
    const item = mapProposal(categorize('Escalada', 'Ginásio da Ana'), i18n.t, 'pt-PT')
    expect(item.title).toContain('Ginásio da Ana')
    expect(item.rows[0]).toMatchObject({ before: 'Escalada', after: 'Ginásio da Ana' })
  })
})
