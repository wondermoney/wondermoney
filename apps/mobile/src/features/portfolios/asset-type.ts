import type { TFunction } from 'i18next'

/** The API's asset type names (`FinancialAssetTypeSeeder`), which it sends in English. */
const ASSET_TYPE_KEYS: Readonly<Record<string, string>> = {
  Stock: 'stock',
  ETF: 'etf',
  'Mutual Fund': 'mutualFund',
  Bond: 'bond',
  Loan: 'loan',
  Derivative: 'derivative',
  Cash: 'cash',
  'Savings Certificate': 'savingsCertificate',
  Crypto: 'crypto',
  Other: 'other',
}

/** An asset type in the app's language; a name this version doesn't know is shown as sent. */
export function translateAssetType(name: string, t: TFunction): string {
  const key = Object.hasOwn(ASSET_TYPE_KEYS, name) ? ASSET_TYPE_KEYS[name] : undefined
  return key ? t(`assetTypes.${key}`) : name
}
