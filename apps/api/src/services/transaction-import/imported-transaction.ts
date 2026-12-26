import { csv } from '@wondermoney/shared';

import type { Transaction } from '@entity/Transaction';

/** The description a file gave the transaction, or null when no file import did: a bank sync writes its own. */
export function importedText({ descriptionDirty, enableBankingTransactionId, externalTransactionId, internalTransactionId, nordigenInternalTransactionId }: Transaction): null | string {
  // A file import stores its line's id as the provider id, or none when the person imported a repeat.
  const fromFile = !enableBankingTransactionId && !externalTransactionId && (!nordigenInternalTransactionId || nordigenInternalTransactionId === internalTransactionId);
  return fromFile && typeof descriptionDirty === 'string' ? csv.bankRowText(descriptionDirty) : null;
}

/** {@link importedText} as SQL: the transaction aliased `alias` (written by the caller, never input) came from a file. Change the two together. */
export function fromFileSql(alias: string): string {
  return `("${alias}"."enable_banking_transaction_id" is null and "${alias}"."external_transaction_id" is null and "${alias}"."description_dirty" is not null
    and ("${alias}"."nordigen_internal_transaction_id" is null or "${alias}"."nordigen_internal_transaction_id" = "${alias}"."internal_transaction_id"))`;
}

/** The amounts a file may have stated for the transaction: before any edit, and in its own currency. */
export function statedAmounts({ originalAmount, originalCurrencyKey, settlementAmount, settlementCurrencyKey, uneditedSettlementAmount }: Transaction): number[] {
  // A row in another currency is stored in the account's, with what the file stated as its original amount.
  const stated = originalCurrencyKey && settlementCurrencyKey && originalCurrencyKey.currencyKey !== settlementCurrencyKey.currencyKey ? originalAmount : undefined;
  return [uneditedSettlementAmount ?? settlementAmount, stated].filter((amount): amount is number => typeof amount === 'number');
}
