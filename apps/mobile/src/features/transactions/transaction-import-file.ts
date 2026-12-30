import type { CsvImportFormat } from '../accounts/accounts-contract'

/** How the session reads a file, as web's import dialog picks it. `statement` is CSV or Excel, read by its columns; the API also recognises the other formats by their content. */
export type TransactionImportFileFormat = 'statement' | ColumnlessImportFormat

/** The formats whose rows need no columns: the review reads them straight away. */
const COLUMNLESS_IMPORT_FORMATS = ['ofx', 'qif', 'camt053', 'ynab', 'actual'] as const
export type ColumnlessImportFormat = (typeof COLUMNLESS_IMPORT_FORMATS)[number]

/**
 * The format the preview read from the file's content, when it has no columns to show. An older
 * API sends no format, and a newer one can send one this build does not know: neither is one.
 */
export function columnlessImportFormat(format: string | undefined): ColumnlessImportFormat | undefined {
  return COLUMNLESS_IMPORT_FORMATS.find((known) => known === format)
}

/** The API reads at most 5 MB (`DEFAULT_CSV_UPLOAD_LIMITS`); web's uploader stops a larger file too. */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024

const FORMAT_BY_EXTENSION: Readonly<Record<string, TransactionImportFileFormat>> = {
  csv: 'statement',
  txt: 'statement',
  xls: 'statement',
  xlsx: 'statement',
  ofx: 'ofx',
  qfx: 'ofx',
  qif: 'qif',
  xml: 'camt053',
}

const FORMAT_BY_MIME_TYPE: Readonly<Record<string, TransactionImportFileFormat>> = {
  'text/csv': 'statement',
  'text/comma-separated-values': 'statement',
  'text/plain': 'statement',
  'application/vnd.ms-excel': 'statement',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'statement',
  'application/x-ofx': 'ofx',
  'application/ofx': 'ofx',
  'application/vnd.intu.qfx': 'ofx',
  'application/qif': 'qif',
  'application/x-qif': 'qif',
  'application/xml': 'camt053',
  'text/xml': 'camt053',
}

/** Files that are plainly something else, refused even when the device does not know their type. */
const OTHER_KIND_EXTENSIONS: ReadonlySet<string> = new Set(['7z', 'apk', 'doc', 'docx', 'exe', 'gif', 'gz', 'heic', 'jpeg', 'jpg', 'js', 'json', 'mp3', 'mp4', 'numbers', 'ods', 'odt', 'pages', 'png', 'ppt', 'pptx', 'rar', 'webp', 'zip'])

const PDF_MIME_TYPE = 'application/pdf'
// Some document providers report an XLSX by its ZIP container. Only .xlsx may use this hint.
const ZIP_MIME_TYPE = 'application/zip'
/** What a device reports for a file whose type it does not know. */
const UNKNOWN_MIME_TYPE = 'application/octet-stream'

/**
 * What the system file picker lets the person choose. OFX, QFX and QIF files often have no type
 * of their own, so `application/octet-stream` is accepted; on iOS that lets any file be chosen.
 * A PDF goes through its own consent and upload, never through the CSV endpoint.
 */
export const IMPORT_PICKER_MIME_TYPES: readonly string[] = [...Object.keys(FORMAT_BY_MIME_TYPE), UNKNOWN_MIME_TYPE, ZIP_MIME_TYPE, PDF_MIME_TYPE]

export type ImportFileCheck =
  | Readonly<{ ok: true; format: TransactionImportFileFormat }>
  | Readonly<{ ok: false; reason: 'pdf' | 'unsupported-type' | 'too-large' | 'empty' }>

/**
 * Whether the app imports a file, and in which format: by its extension, else by the type the
 * device reports (some Android providers name a file without its extension). When neither says, as
 * for an OFX file a bank names `export.dat`, it is sent as a statement and the API reads its content.
 */
export function checkImportFile(file: Readonly<{ name: string; mimeType?: string; size?: number }>): ImportFileCheck {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name.trim())?.[1]?.toLowerCase() ?? ''
  const mimeType = file.mimeType?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (OTHER_KIND_EXTENSIONS.has(extension) || /^(image|audio|video)\//.test(mimeType)) return { ok: false, reason: 'unsupported-type' }
  if (mimeType === ZIP_MIME_TYPE && extension !== 'xlsx') return { ok: false, reason: 'unsupported-type' }
  if (extension === 'pdf' || mimeType === PDF_MIME_TYPE) return { ok: false, reason: 'pdf' }
  if (file.size === 0) return { ok: false, reason: 'empty' }
  const untyped = mimeType === '' || mimeType === UNKNOWN_MIME_TYPE
  const format = FORMAT_BY_EXTENSION[extension] ?? FORMAT_BY_MIME_TYPE[mimeType] ?? (untyped ? 'statement' : undefined)
  if (!format) return { ok: false, reason: 'unsupported-type' }
  if (file.size !== undefined && file.size > MAX_IMPORT_FILE_BYTES) return { ok: false, reason: 'too-large' }
  return { ok: true, format }
}

/** What the upload response says to do with the file: import it, or stop. */
export type UploadDecision =
  | { action: 'import' }
  | { action: 'stop'; reason: 'unsupported-bank' | 'unknown-format' }

/** An API that reports no format leaves it to `isSupportedBank`. */
export function decideUpload(upload: Readonly<{ csvImportFormat?: CsvImportFormat; isSupportedBank: boolean }>): UploadDecision {
  switch (upload.csvImportFormat) {
    case 'bank':
    case 'generic':
      return { action: 'import' }
    case 'unknown':
      return { action: 'stop', reason: 'unknown-format' }
    case undefined:
      return upload.isSupportedBank ? { action: 'import' } : { action: 'stop', reason: 'unsupported-bank' }
  }
}
