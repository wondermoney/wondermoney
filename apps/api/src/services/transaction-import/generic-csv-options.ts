import type { EntityManager } from '@mikro-orm/postgresql';

import { Currency } from '@entity/Currency';
import { TransactionType } from '@entity/TransactionType';

/**
 * The generic CSV template names its transaction types and currencies by number. The adapter is
 * pure, so whoever reads the file resolves them here and hands it the instance's names and codes.
 * The preview and the import both do, so a type decides the same sign in each.
 */
export async function genericCsvOptions(em: EntityManager): Promise<{ currencies: Record<string, string>; transactionTypes: Record<string, string> }> {
  const [types, currencies] = await Promise.all([
    em.find(TransactionType, {}, { fields: ['transactionTypeKey', 'name'] }),
    em.find(Currency, {}, { fields: ['currencyKey', 'code'] }),
  ]);
  return {
    currencies: Object.fromEntries(currencies.map((currency) => [String(currency.currencyKey), currency.code])),
    transactionTypes: Object.fromEntries(types.map((type) => [String(type.transactionTypeKey), type.name])),
  };
}
