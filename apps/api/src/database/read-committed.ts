import type { ConfigurationSource } from '@config/configuration';

/**
 * The `pg` startup `options` for a connection that starts every transaction at READ COMMITTED,
 * whatever `default_transaction_isolation` the database, the role or `postgresql.conf` sets.
 *
 * Every pool the API and the worker open passes them: MikroORM's (`mikro-orm.config.ts`),
 * better-auth's (`services/auth/better-auth-pool.ts`) and pg-boss's (`jobs/pgboss.config.ts`, and
 * the HTTP process's own producer pool). Code that takes an advisory lock and then checks for an
 * operation already in progress, or for existing data, relies on it: at READ COMMITTED the check
 * after the lock takes a new snapshot and sees what a racing caller committed during the wait,
 * where a REPEATABLE READ transaction would reuse the snapshot of its first statement and let both
 * callers through.
 *
 * `pg` reads `PGOPTIONS` only for a connection given no `options`, so the operator's `PGOPTIONS`
 * (such as `-c statement_timeout=5000`) comes first here, then the caller's `extra`, then the
 * isolation, last so that it wins over an isolation `PGOPTIONS` sets. Read when the pool is built,
 * not at import, since `.env` may be loaded after. The space in the value is escaped with a
 * backslash, as the server parses `options`.
 *
 * A startup option rather than a `SET` on connect: it is in force from the first statement, and
 * `RESET ALL` returns to it. A connection pooler that drops or refuses startup `options` already
 * breaks better-auth, whose `search_path` is set the same way. `pg` lets values in a connection
 * string win over explicit ones, so a `DATABASE_URL` with `?options=` in its query would replace
 * all of this; `config/database-target.ts` refuses such a URL for that reason.
 */
export function readCommittedStartupOptions(extra?: string, env: ConfigurationSource = process.env): string {
  return [env['PGOPTIONS'], extra, '-c default_transaction_isolation=read\\ committed']
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(' ');
}
