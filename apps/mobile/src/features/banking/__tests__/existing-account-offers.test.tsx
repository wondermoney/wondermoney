import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { existingAccountOffersResponseSchema, type ExistingAccountOfferDto } from '../existing-account-offers-contract'
import { ConnectionsScreen } from '../connections-screen'
import { classifyExistingAccountOfferFailure } from '../use-existing-account-offers'

/*
 * A bank link that found an account another member already linked (a joint account) added nothing
 * for it and waits for the person: use the household's account, or add a separate copy. The
 * connections screen names the account and who linked it, and hands the choice on.
 */

const offer: ExistingAccountOfferDto = {
  connectionId: 7,
  currency: 'EUR',
  existingAccount: { accountName: 'Our joint account' },
  ibanEnding: '0154',
  institutionName: 'Banco Exemplo',
  linkedBy: { firstName: 'Ana', lastName: 'Sousa' },
  offerId: 42,
  sessionAccountName: 'Conta Ordenado',
}

const renderScreen = async (props: Partial<Parameters<typeof ConnectionsScreen>[0]>) => {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <ConnectionsScreen onBack={jest.fn()} onRetry={jest.fn()} state={{ status: 'loaded', rows: [] }} {...props} />
    </I18nextProvider>,
  )
}

describe('accounts already in the household', () => {
  it('names the household account and who linked it', async () => {
    const view = await renderScreen({ existingAccountOffers: [offer], onDecideExistingAccountOffer: jest.fn() })

    expect(view.getByText(/Our joint account/)).toBeOnTheScreen()
    expect(view.getByText(/linked by Ana/)).toBeOnTheScreen()
    expect(view.getByText(/0154/)).toBeOnTheScreen()
  })

  it('hands on the choice for that offer', async () => {
    const onDecide = jest.fn()
    const view = await renderScreen({ existingAccountOffers: [offer], onDecideExistingAccountOffer: onDecide })

    await fireEvent.press(view.getByRole('button', { name: 'Use existing account' }))
    await fireEvent.press(view.getByRole('button', { name: 'Add separate copy' }))

    expect(onDecide.mock.calls).toEqual([[42, 'use_existing'], [42, 'add_separate']])
  })

  it('holds both choices while one is on its way', async () => {
    const onDecide = jest.fn()
    const view = await renderScreen({ existingAccountOffers: [offer], onDecideExistingAccountOffer: onDecide, decidingExistingAccountOffer: { offerId: 42, choice: 'use_existing' } })

    await fireEvent.press(view.getByRole('button', { name: 'Add separate copy' }))

    expect(onDecide).not.toHaveBeenCalled()
  })

  it('says when the household account is gone, so the person can add their own', async () => {
    const view = await renderScreen({ existingAccountOffers: [offer], onDecideExistingAccountOffer: jest.fn(), existingAccountOfferFailure: { offerId: 42, failure: 'unavailable' } })

    expect(view.getByRole('alert')).toHaveTextContent(/no longer in your household/)
  })

  it('offers a household viewer no choice', async () => {
    const view = await renderScreen({ existingAccountOffers: [offer], onDecideExistingAccountOffer: jest.fn(), readOnly: true })

    expect(view.getByText(/Our joint account/)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Use existing account' })).not.toBeOnTheScreen()
  })

  it('says when the bank connection ended before a copy could be added', async () => {
    const view = await renderScreen({ existingAccountOffers: [offer], onDecideExistingAccountOffer: jest.fn(), existingAccountOfferFailure: { offerId: 42, failure: 'connection-ended' } })

    expect(view.getByRole('alert')).toHaveTextContent(/Connect the bank again/)
  })

  it('shows nothing with nothing to decide', async () => {
    const view = await renderScreen({ existingAccountOffers: [], onDecideExistingAccountOffer: jest.fn() })

    expect(view.queryByTestId('existing-account-offers')).not.toBeOnTheScreen()
  })

  it('reads the API list, and the refusal for an account that is gone', () => {
    expect(existingAccountOffersResponseSchema.parse({ offers: [{ ...offer, extra: true }] }).offers[0]?.offerId).toBe(42)
    expect(classifyExistingAccountOfferFailure(new ApiError('http', 409, { serverCode: 'existing_account_unavailable' }))).toBe('unavailable')
    expect(classifyExistingAccountOfferFailure(new ApiError('http', 409, { serverCode: 'existing_account_offer_connection_ended' }))).toBe('connection-ended')
  })
})
