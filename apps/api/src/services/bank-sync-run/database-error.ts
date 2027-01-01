import { isDatabaseError, ScrubbedDatabaseError } from '@utils/database-error';

/**
 * A database error a bank sync hit, described by its name, SQLSTATE, constraint and column, with
 * the driver error's stack frames but never its message ({@link ScrubbedDatabaseError}).
 */
export class BankSyncDatabaseError extends ScrubbedDatabaseError {
  constructor(error: unknown) {
    super(error, 'Bank sync database error');
  }
}

/**
 * The error a bank sync logs and reports in place of `error`: a database error as a
 * {@link BankSyncDatabaseError}, anything else as it is.
 */
export function reportableSyncError(error: unknown): unknown {
  return isDatabaseError(error) && !(error instanceof ScrubbedDatabaseError) ? new BankSyncDatabaseError(error) : error;
}
