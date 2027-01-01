import type { PostgreSqlConnection, Transaction } from '@mikro-orm/postgresql';

/** MikroORM's 'get' returns undefined for an empty result, but execute only accepts a row type. */
export function queryOne<Row extends object>(
  connection: PostgreSqlConnection,
  sql: string,
  params: readonly unknown[],
  ...transaction: [Transaction?]
): Promise<Row | undefined> {
  return connection.execute<Row>(sql, params, 'get', ...transaction);
}
