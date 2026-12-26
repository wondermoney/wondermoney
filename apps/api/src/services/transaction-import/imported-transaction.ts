import { csv } from '@wondermoney/shared';

import type { Transaction } from '@entity/Transaction';

/** The description a file gave the transaction, or null when no file import did: a bank sync writes its own. */
export function importedText({ descriptionDirty, enableBankingTransactionId, externalTransactionId, internalTransactionId, nordigenInternalTransactionId }: Transaction): null | string {
  // A file import stores its line's id as the provider id, or none when the person imported a repeat.
  const fromFile = !enableBankingTransactionId && !externalTransactionId && (!nordigenInternalTransactionId || nordigenInternalTransactionId === internalTransactionId);
  return fromFile && typeof descriptionDirty === 'string' ? csv.bankRowText(descriptionDirty) : null;
}

/** The amounts a file may have stated for the transaction: before any edit, and in its own currency. */
export function statedAmounts({ originalAmount, originalCurrencyKey, settlementAmount, settlementCurrencyKey, uneditedSettlementAmount }: Transaction): number[] {
  // A row in another currency is stored in the account's, with what the file stated as its original amount.
  const stated = originalCurrencyKey && settlementCurrencyKey && originalCurrencyKey.currencyKey !== settlementCurrencyKey.currencyKey ? originalAmount : undefined;
  return [uneditedSettlementAmount ?? settlementAmount, stated].filter((amount): amount is number => typeof amount === 'number');
}
