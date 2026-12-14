/** Types that move money between the household's own accounts. */
export const TRANSFER_TYPE_NAMES = ['TRANSFER_IN', 'TRANSFER_OUT'] as const;

/** A row with no type passes. The caller supplies the SQL table alias. */
export function notTransferSql(alias: string): string {
  return `not exists (select 1 from "transaction_type" transfer_type where transfer_type."transaction_type_key" = "${alias}"."transaction_type_key" and transfer_type."name" in (${TRANSFER_TYPE_NAMES.map((name) => `'${name}'`).join(', ')}))`;
}
