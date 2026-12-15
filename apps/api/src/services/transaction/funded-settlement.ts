import type { Transaction } from '@entity/Transaction';

type Settlement = Pick<Transaction, 'editedSettlementAmount' | 'settlementAmount' | 'uneditedSettlementAmount'>;

/** An edit selects part of a payment. A later bank correction can lower that limit or reverse it. */
export function fundedSettlementAmount(transaction: Settlement): null | number {
  const amount = transaction.editedSettlementAmount ?? transaction.settlementAmount ?? null;
  const bank = transaction.uneditedSettlementAmount;
  if (amount === null || bank == null) return amount;
  const direction = Math.sign(amount);
  return direction === Math.sign(bank) ? direction * Math.min(Math.abs(amount), Math.abs(bank)) : 0;
}

/** SQL form of {@link fundedSettlementAmount}, with `alias` supplied by the caller. */
export function fundedSettlementAmountSql(alias: string): string {
  const row = `"${alias}"`;
  const amount = `coalesce(${row}."edited_settlement_amount", ${row}."settlement_amount")`;
  const bank = `${row}."unedited_settlement_amount"`;
  return `(case when ${amount} < 0 then least(0, greatest(${amount}, ${bank}))
    when ${amount} > 0 then greatest(0, least(${amount}, ${bank})) else ${amount} end)`;
}
