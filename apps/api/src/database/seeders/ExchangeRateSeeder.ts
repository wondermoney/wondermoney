import type { EntityManager } from '@mikro-orm/core';
import { Seeder } from '@mikro-orm/seeder';

import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { buildRows } from '@service/market-data/ecb-reference-rates';

import ecbReferenceRates from './ecb_reference_rates_20191231_20221215.json' with { type: 'json' };

/**
 * The ECB's reference rates from 2019-12-31 to 2022-12-15 for the euro and 11 currencies, as the
 * ECB published them, with every inverse and cross rate built as the refresh builds them: a
 * refresh finds them equal and leaves them alone. The refresh stores the rest of the history,
 * before and after, on its first run.
 */
export class ExchangeRateSeeder extends Seeder {
  run(em: EntityManager, { currencies }: { currencies: Currency[] }): Promise<void> {
    const byKey = new Map(currencies.map((currency) => [currency.currencyKey, currency]));
    const currencyKeyMap = new Map(currencies.map((currency) => [currency.code, currency.currencyKey]));
    for (const row of buildRows(ecbReferenceRates, currencyKeyMap)) {
      const fromCurrency = byKey.get(row.from_currency_key);
      const toCurrency = byKey.get(row.to_currency_key);
      if (!fromCurrency || !toCurrency) throw new Error('Missing currency for exchange rate');
      em.create(ExchangeRate, { date: row.date, fromCurrency, rate: row.rate, toCurrency }, { partial: true });
    }
    return Promise.resolve();
  }
}
