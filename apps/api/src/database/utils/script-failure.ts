import { databaseErrorsIn, operatorWordsOf, scrubDatabaseError } from '@utils/database-error';

/**
 * What a script prints, through `console.error`, when it fails: an error of its own by its message; one
 * from the database as the API reports it, by its SQLSTATE, table, constraint and place, after the
 * database's own words where they quote no row.
 */
export function scriptFailure(error: unknown, label?: string): unknown[] {
  const isFromDatabase = databaseErrorsIn(error).length > 0;
  const words = operatorWordsOf(error);
  return [
    ...(label ? [label] : []),
    ...(words ? [words] : []),
    isFromDatabase ? scrubDatabaseError(error) : error instanceof Error ? error.message : error,
  ];
}
