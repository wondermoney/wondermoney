import { isActualFile } from './actual';
import { isCamt053File } from './camt053';
import { isGenericCsvTemplate } from './generic-csv';
import { isOfxFile } from './ofx';
import { isQifFile } from './qif';
import type { ImportFormat } from './types';
import { isYnabFile } from './ynab';

/** The formats a file's own content gives away, in the order they are tried. */
const DETECTORS = [
  ['ofx', isOfxFile],
  ['generic-csv', isGenericCsvTemplate],
  ['qif', isQifFile],
  ['camt053', isCamt053File],
  ['ynab', isYnabFile],
  ['actual', isActualFile],
] as const satisfies readonly (readonly [ImportFormat, (input: Uint8Array) => boolean])[];

/**
 * The format that reads a file. The content decides, because a file can arrive with no extension or
 * a wrong one; `declared`, what the client took it for, stands when the content is that format or
 * none a reader recognises. A statement (CSV or a spreadsheet) has no signature of its own, so it is
 * what is left. The preview and the import both ask this, so they read a file the same way.
 */
export function detectImportFormat(input: Uint8Array, declared: ImportFormat = 'statement'): ImportFormat {
  const recognised = DETECTORS.filter(([, matches]) => matches(input)).map(([format]) => format);
  return recognised.find((format) => format === declared) ?? recognised[0] ?? declared;
}
