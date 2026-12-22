import { changeSincePurchase, isEstimated, shownValue, splitAssets } from './manual-assets-view-model'
import { assetFixture } from './test-fixtures'

describe('manual assets view model', () => {
  it('lists active assets by name and keeps archived ones apart', () => {
    const { active, archived } = splitAssets([
      { archived: false, name: 'home' },
      { archived: true, name: 'Old car' },
      { archived: false, name: 'Car' },
    ])
    expect(active.map((asset) => asset.name)).toEqual(['Car', 'home'])
    expect(archived.map((asset) => asset.name)).toEqual(['Old car'])
  })

  it('shows an archived asset at its last valuation', () => {
    expect(shownValue(assetFixture)).toBe(250_000)
    expect(shownValue({ ...assetFixture, archived: true, value: null })).toBe(250_000)
  })

  it('works out the change since purchase, with no ratio over a zero price', () => {
    expect(changeSincePurchase(assetFixture)).toEqual({ amount: 50_000, ratio: 0.25 })
    expect(changeSincePurchase({ purchasePrice: 0, value: 10 })).toEqual({ amount: 10, ratio: null })
    expect(changeSincePurchase({ purchasePrice: null, value: 10 })).toBeNull()
  })

  it('calls a value estimated only when a growth rule has moved it', () => {
    const growthRule = { annualRatePercent: 5, startDate: null }
    expect(isEstimated({ ...assetFixture, growthRule, value: 262_500 })).toBe(true)
    expect(isEstimated({ ...assetFixture, growthRule })).toBe(false)
    expect(isEstimated(assetFixture)).toBe(false)
  })
})
