import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { HoldingDetailScreen } from './holding-detail-screen'
import { portfolioHoldingsResponseSchema } from './portfolios-contract'
import { mapHoldings, type HoldingViewModel } from './portfolios-view-model'

const apiHolding = {
  allocation: 100, averageBuyPrice: 90, currency: 'EUR', currentPrice: 110, currentValue: 1100, financialAssetKey: 9,
  financialAssetName: 'Gone Corp', financialAssetSymbol: 'GONE', financialAssetType: 'Stock', quantity: 10, unrealizedGains: 200, unrealizedGainsPercentage: 22.2,
}
const holding: HoldingViewModel = {
  allocation: 100, averageBuyPrice: 90, currency: 'EUR', currentPrice: 110, currentValue: 1100,
  gain: 200, gainPercent: 22.2, id: 9, isInvalid: false, name: 'Gone Corp', quantity: 10, symbol: 'GONE', type: 'Stock',
}
const screenProps = { onBack: jest.fn(), onRefresh: jest.fn(), onLogout: jest.fn() }

async function renderDetail(locale: string, detail: HoldingViewModel) {
  const i18n = await initMobileI18n(locale)
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <HoldingDetailScreen state={{ status: 'loaded', holding: detail, activity: [], refreshing: false }} {...screenProps} />
    </I18nextProvider>,
  )
  return { i18n, view }
}

describe('a holding whose price is the last one stored', () => {
  it('is read from the API, and a server that does not send the flag reads as a current price', () => {
    const [stale, current] = mapHoldings(portfolioHoldingsResponseSchema.parse({ holdings: [{ ...apiHolding, priceStale: true }, apiHolding] }))
    expect(stale?.priceStale).toBe(true)
    expect(current?.priceStale).toBe(false)
  })

  it.each(['en', 'pt-PT', 'es', 'it', 'fr', 'de'])('says so under the price on the holding detail (%s)', async (locale) => {
    const { i18n, view } = await renderDetail(locale, { ...holding, priceStale: true })
    expect(view.getByText(i18n.t('holdingDetail.priceStale'))).toBeOnTheScreen()
    expect(view.getByLabelText(i18n.t('holdingDetail.priceStale'), { exact: false })).toBeOnTheScreen()
  })

  it('says nothing for a current price', async () => {
    const { i18n, view } = await renderDetail('en', holding)
    expect(view.queryByText(i18n.t('holdingDetail.priceStale'))).not.toBeOnTheScreen()
  })
})

describe('a holding whose symbol the provider does not recognise, with no price at all', () => {
  const unpricedApi = { ...apiHolding, allocation: null, currentPrice: null, currentValue: null, unrealizedGains: null, unrealizedGainsPercentage: null }
  const unpriced: HoldingViewModel = { ...holding, allocation: null, currentPrice: null, currentValue: null, gain: null, gainPercent: null }

  it('is read from the API, and a server that does not send the flag reads as a pending price', () => {
    const [unrecognised, pending] = mapHoldings(portfolioHoldingsResponseSchema.parse({ holdings: [{ ...unpricedApi, symbolUnrecognised: true }, unpricedApi] }))
    expect(unrecognised?.symbolUnrecognised).toBe(true)
    expect(pending?.symbolUnrecognised).toBe(false)
  })

  it.each(['en', 'pt-PT', 'es', 'it', 'fr', 'de'])('says so where the price would be on the holding detail (%s)', async (locale) => {
    const { i18n, view } = await renderDetail(locale, { ...unpriced, symbolUnrecognised: true })
    expect(view.getByText(i18n.t('holdingDetail.symbolUnrecognised'))).toBeOnTheScreen()
    expect(view.getByLabelText(i18n.t('holdingDetail.symbolUnrecognised'), { exact: false })).toBeOnTheScreen()
    expect(view.queryByText(i18n.t('holdingDetail.priceStale'))).not.toBeOnTheScreen()
  })

  it('says nothing more than that the price is unavailable when the flag is absent', async () => {
    const { i18n, view } = await renderDetail('en', unpriced)
    expect(view.queryByText(i18n.t('holdingDetail.symbolUnrecognised'))).not.toBeOnTheScreen()
  })
})
