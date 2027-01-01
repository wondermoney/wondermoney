import type { EntityManager } from '@mikro-orm/core';
import { currencyDecimals } from '@wondermoney/shared';

import type { Account } from '@entity/Account';
import type { Currency } from '@entity/Currency';
import { convertWithStatus, rateScope } from '@service/currency/exchange-rate';
import { BadRequestError } from '@utils/errors';
import { big, toNumber } from '@utils/money';

/** What `account` receives of what was sent: the same amount, or in another currency the amount at the day's rate, null without one. */
export async function suggestedAmount(em: EntityManager, sent: { amount: number; currency: Currency; date: Date }, account: Account, tenantKey: number) {
  if (account.currencyKey.currencyKey === sent.currency.currencyKey) return { amount: sent.amount, differentCurrency: false };
  const conversion = await convertWithStatus(em, sent.amount, sent.currency, account.currencyKey, sent.date, rateScope(tenantKey));
  const converted = conversion.amount === null ? null : toNumber(big(conversion.amount), currencyDecimals(account.currencyKey.code));
  return { amount: converted, differentCurrency: true };
}

/** What was received for each unit sent, as stored beside the transfer: refused when it or the amount doesn't fit its column. */
export function transferRate(received: number, sent: number): number {
  const rate = toNumber(big(received).div(sent), 8);
  if (rate >= 1e10 || received >= 1e14) throw new BadRequestError('Enter the amount received');
  return rate;
}
