import { expect, it } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import type { TestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { OPERATIONS } from '../../route-catalog';

/**
 * The CSV reports against the document. A CSV has no schema, so its columns are named in the
 * operation's description, in the order of the file: `Columns: ...`, or for a file of several
 * tables, each under a line that names it, ``After the line `# nodes`, columns: ...``.
 */

interface DocumentedCsvCase {
  call: (household: Household) => Promise<{ headers: Record<string, string>; status: number; text: string }>;
  /** The catalog's key for the route. */
  route: string;
}

interface Table {
  columns: string;
  /** The line above the columns, in a file of several tables. */
  title?: string;
}

const documentedTables = (description: string): Table[] =>
  [...description.matchAll(/(?:After the line `([^`]+)`, columns|Columns): ([^.]+)\./g)].map(([, title, columns = '']) => ({ columns: columns.replace(/[`\s]/g, ''), title }));

/** One test per case, each on a new household. */
export function itSendsTheDocumentedCsv(db: TestDatabase, cases: DocumentedCsvCase[]) {
  it.each(cases)('$route', async ({ call, route }) => {
    const definition = OPERATIONS[route];
    const tables = documentedTables(definition?.description ?? '');
    expect({ contentType: definition?.contentType, namesItsColumns: tables.length > 0 }).toEqual({ contentType: 'text/csv', namesItsColumns: true });

    const { headers, status, text } = await call(await seedHousehold(db.em()));

    expect({ status, type: headers['content-type'] }).toEqual({ status: 200, type: 'text/csv; charset=utf-8' });
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    expect(lines.slice(0, tables[0]?.title ? 2 : 1)).toEqual([tables[0]?.title, tables[0]?.columns].filter(Boolean));
    for (const { columns, title } of tables) {
      const header = title ? lines.indexOf(title) + 1 : 0;
      expect(lines[header], title).toBe(columns);
      // A file with no rows would prove only its first line.
      expect(lines[header + 1]?.split(',').length, `a row under ${columns}`).toBe(columns.split(',').length);
    }
  });
}
