import type { EntityManager } from '@mikro-orm/postgresql';

import { TransactionImportRowStatus } from '@entity/TransactionImportRow';
import { TransactionImportSessionStatus } from '@entity/TransactionImportSession';

/**
 * Which accounts an import's lines reached, and the newest day they hold for each: what says that an
 * account has a month's statement (`services/email/import-reminder.service.ts`). Read from the lines
 * while they are kept; the sweep and a cancel, which delete them, leave it on the session
 * (`TransactionImportSession.reachedAccounts`). An alias here is written by the caller, never input.
 */

const quoted = (statuses: string[]) => `(${statuses.map((status) => `'${status}'`).join(', ')})`;
const REPEATS = quoted([TransactionImportRowStatus.DUPLICATE, TransactionImportRowStatus.POSSIBLE_DUPLICATE]);

/** SQL: when the committed import `alias` finished; one from before that was recorded goes by its last change, which was its commit. */
export const importedAtSql = (alias: string) => `coalesce("${alias}"."committed_at", "${alias}"."updated_at")`;

/** SQL, over lines `r`: the newest readable day, leaving out a payment still to come at `at`. */
const newestDay = (at: string) => {
  // As text, `yyyy-mm-dd`: a date no reader should have written cannot fail a whole run.
  const day = `left("r"."normalized" ->> 'date', 10)`;
  return `max(${day}) filter (where ${day} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${day} <= to_char((${at} + interval '1 day') at time zone 'UTC', 'YYYY-MM-DD'))`;
};

/**
 * SQL: (`account_key`, `newest`) of the accounts the lines of the committed session `alias` reached:
 * written there, or already there. A session none of whose lines reached one stands for the account
 * it was started on, such as the empty statement of a month with no movements.
 */
export function committedReachSql(alias: string): string {
  const reached = `"r"."transaction_import_session_key" = "${alias}"."transaction_import_session_key" and "r"."target_account_key" is not null and "r"."status" in ${quoted([TransactionImportRowStatus.IMPORTED, TransactionImportRowStatus.SKIPPED])}`;
  return `(
    select "r"."target_account_key" as "account_key", ${newestDay(importedAtSql(alias))} as "newest"
      from "transaction_import_row" "r" where ${reached} group by "r"."target_account_key"
    union all
    select "${alias}"."account_key", null
     where "${alias}"."account_key" is not null and not exists (select 1 from "transaction_import_row" "r" where ${reached}))`;
}

/**
 * SQL: the same for the session `alias`, read but not committed: the accounts for which every line
 * repeats what is there, so there is nothing to import. A line that could not be read says nothing.
 */
export function reviewedReachSql(alias: string): string {
  const ofSession = `"r"."transaction_import_session_key" = "${alias}"."transaction_import_session_key"`;
  return `(
    select "r"."target_account_key" as "account_key", ${newestDay(`"${alias}"."updated_at"`)} as "newest"
      from "transaction_import_row" "r" where ${ofSession} and "r"."target_account_key" is not null
     group by "r"."target_account_key"
    having bool_or("r"."status" in ${REPEATS}) and not bool_or("r"."status" = '${TransactionImportRowStatus.NEW}')
    union all
    select "${alias}"."account_key", null
     where "${alias}"."account_key" is not null and "${alias}"."status" = '${TransactionImportSessionStatus.READY}' and not exists (select 1 from "transaction_import_row" "r" where ${ofSession}))`;
}

/** What {@link reviewedReachSql} reads for one session, to keep before its lines are deleted; null when there is nothing to keep. */
export async function reviewedReach(em: EntityManager, sessionKey: number): Promise<null | Record<string, null | string>> {
  const rows = await em.getConnection().execute<{ account_key: number; newest: null | string }[]>(
    `select "reach"."account_key", "reach"."newest" from "transaction_import_session" "s" cross join lateral ${reviewedReachSql('s')} "reach" where "s"."transaction_import_session_key" = ?`,
    [sessionKey],
    'all',
    em.getTransactionContext(),
  );
  return rows.length === 0 ? null : Object.fromEntries(rows.map((row) => [String(row.account_key), row.newest]));
}
