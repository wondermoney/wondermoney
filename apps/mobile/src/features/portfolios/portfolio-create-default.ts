import type { PortfolioCurrencyDto } from './portfolios-contract'

const isCurrencyCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value)

export function selectPortfolioDefaultCurrency(
  currencies: readonly PortfolioCurrencyDto[],
  viewerCode: unknown,
  reportingCode: unknown,
): number | null {
  const available = new Map(currencies.map((currency) => [currency.code, currency.currencyKey]))
  for (const candidate of [viewerCode, reportingCode]) {
    if (isCurrencyCode(candidate) && available.has(candidate)) return available.get(candidate)!
  }
  return null
}
