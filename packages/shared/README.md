# @wondermoney/shared

Shared utilities and services for WonderMoney applications.

A private workspace package: the API, the web app and the mobile app depend on it as
`workspace:*`. The API imports the built `dist/`; web and mobile import only the dependency-free
subpath entries listed below, straight from source. Build it with
`pnpm --filter @wondermoney/shared build:lib` (the root `pnpm build:lib` builds both packages).

## What is included

- **CSV and spreadsheet parsing** (`csv`): bank and broker statement parsers
  (`getBankParser`, `getBrokerParser`), `parseExcel` and `parseCsv`. `parseExcel` reads only xlsx,
  xls and HTML tables (`UnsupportedSpreadsheetError` for anything else: xlsb, ODS, text), checks
  the file against `DEFAULT_SPREADSHEET_LIMITS` (or the limits passed to it) before SheetJS reads
  it, asks SheetJS for the first sheet's values only, and cuts each text cell to `maxFieldLength`
  (refusing rows past `MAX_TEXT_CHARACTERS` of text in all). The checks are in
  `lib/csv/parsers/spreadsheet-guard.ts`; a file past them gets a `SpreadsheetLimitError`. The API
  also runs it in a worker thread with a heap limit and a deadline (`parseSpreadsheetRows`).
- **Transaction file import** (`transactionImport`): adapters for OFX, QIF, CAMT.053, YNAB and
  Actual exports and generic CSV, with the review helpers the import flow uses.
- **Transaction helpers**: `generateInternalTransactionId` (a stable id used to de-duplicate
  imported bank transactions), `generateInternalFinancialTransactionId`,
  `normalizePortfolioTransactionQuantity` and `extractDataFromTransactionDescription`.
- **Locale rule presets** (`RULE_PRESETS`, `getRulePreset`, `matchRulePreset`,
  `findRulePresetViolations`): reviewed `wondermoney-rules` files in `lib/rule-presets/` that
  recognise well-known national merchants. A preset only sets categories, merchants and
  descriptions on money out; `tests/rule-presets.test.ts` checks every file, and
  `apps/docs/scripts/rule-presets.mjs` writes their contents into the Rules docs page.
- **EODHD client** (`Eodhd`, `EodhdError`, `EodhdTypes`): market data — ticker search, quotes,
  historical prices, dividends, splits, fundamentals and news.
- **Dependency-free entries for the clients**:
  `@wondermoney/shared/decimal` (locale-aware parsing of typed amounts), `/amount-expression`
  (arithmetic in amount fields), `/bank-sync` (the bank-sync error codes), `/crypto-wallet`
  (refusing a pasted private key or seed phrase), `/csv-escape` (RFC 4180 escaping and CSV
  formula-injection neutralization), `/dashboard-layout` (the home sections' order
  and visibility), `/loan-term` (how long a loan has left, and whether its payment clears it in time), `/onboarding-goals` (the goals onboarding offers), `/realized-gains-csv` (the CSV of a portfolio's sales), `/report-range` (the longest date range a report accepts), `/report-transactions` (the transactions behind a report's figure), `/trade-date` (the calendar day of a portfolio trade), `/portfolio-figures` (how far an asset class is from its target, which are below it, and the dividends still to come), `/asset-valuation` (how much each valuation differs from the one before), `/budget-period` (the days left in a budget month), `/budget-recurrence` (a monthly amount as an amount per occurrence, a currency's decimals, and whether spending is over plan), `/name-match` and `/analytics` (the product analytics event catalogue,
  `lib/analytics/README.md`).

## Usage

```typescript
import { csv, Eodhd, EodhdError, generateInternalTransactionId } from '@wondermoney/shared';

const eodhd = new Eodhd({ apiKey: process.env.EODHD_API_KEY });

try {
  const results = await eodhd.search('Apple');
} catch (error) {
  if (error instanceof EodhdError) {
    console.error(error.code, error.status, error.message);
  }
}
```

`EodhdConfig` accepts `apiKey`, `baseUrl` and `debug`. The client has no cache of its own; the
API caches market-data responses.

## Checks

```bash
pnpm --filter @wondermoney/shared test
pnpm --filter @wondermoney/shared lint
```
