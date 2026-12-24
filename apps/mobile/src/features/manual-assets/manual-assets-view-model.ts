import type { ManualAssetDto } from './manual-assets-contract'

export type ValuePoint = Readonly<{ date: string; value: number }>

/** Assets that count today first, by name; archived ones apart. */
export function splitAssets<T extends Pick<ManualAssetDto, 'archived' | 'name'>>(assets: readonly T[]): { active: T[]; archived: T[] } {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  return {
    active: assets.filter((asset) => !asset.archived).sort(byName),
    archived: assets.filter((asset) => asset.archived).sort(byName),
  }
}

/** Web's `valueByKind`: what the counted assets are worth per kind, in the reader's currency, largest first. */
export function valueByKind(assets: readonly Pick<ManualAssetDto, 'kind' | 'valueInUserCurrency'>[]): { kind: ManualAssetDto['kind']; value: number }[] {
  const totals = new Map<ManualAssetDto['kind'], number>()
  for (const { kind, valueInUserCurrency } of assets) {
    // No rate, no value: it is out of the page's total too.
    if (valueInUserCurrency === null) continue
    totals.set(kind, (totals.get(kind) ?? 0) + valueInUserCurrency)
  }
  return [...totals].map(([kind, value]) => ({ kind, value })).sort((a, b) => b.value - a.value)
}

/** What the asset is worth on its page: today's value, or for an archived one its last valuation. */
export function shownValue(asset: Pick<ManualAssetDto, 'archived' | 'lastValuation' | 'value'>): number | null {
  return asset.archived ? (asset.lastValuation?.value ?? null) : asset.value
}

/** Today's value less the purchase price, in the asset's currency; null without both. */
export function changeSincePurchase(asset: Pick<ManualAssetDto, 'purchasePrice' | 'value'>): { amount: number; ratio: number | null } | null {
  if (asset.value === null || asset.purchasePrice === null) return null
  const amount = asset.value - asset.purchasePrice
  return { amount, ratio: asset.purchasePrice === 0 ? null : amount / asset.purchasePrice }
}

/** Today's value comes from the growth rule rather than straight from a valuation. */
export function isEstimated(asset: Pick<ManualAssetDto, 'growthRule' | 'lastValuation' | 'value'>): boolean {
  return asset.growthRule !== null && asset.value !== null && asset.lastValuation !== null && asset.value !== asset.lastValuation.value
}

/** A calendar day (`YYYY-MM-DD`) in the reader's language, never shifted by their time zone. */
export function formatDay(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))
}

/** Today as the `YYYY-MM-DD` of the reader's own calendar. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
