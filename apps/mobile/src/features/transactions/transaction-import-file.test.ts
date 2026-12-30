import { checkImportFile, decideUpload, IMPORT_PICKER_MIME_TYPES, MAX_IMPORT_FILE_BYTES } from './transaction-import-file'

describe('checkImportFile', () => {
  it.each([
    ['statement.csv', 'statement'],
    ['STATEMENT.CSV ', 'statement'],
    ['statement.txt', 'statement'],
    ['statement.xls', 'statement'],
    ['statement.XLSX', 'statement'],
    ['bank.OFX', 'ofx'],
    ['bank.qfx', 'ofx'],
    ['money.qif', 'qif'],
    ['camt.xml', 'camt053'],
  ])('reads %s in the format web picks for it (%s)', (name, format) => {
    expect(checkImportFile({ name })).toEqual({ ok: true, format })
  })

  it('goes by the type the device reports when the name has no extension it knows', () => {
    expect(checkImportFile({ name: 'statement', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'October 2026.1', mimeType: 'Text/CSV; charset=utf-8' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'document', mimeType: 'application/pdf' })).toEqual({ ok: false, reason: 'pdf' })
  })

  it('leaves a file whose extension and type say nothing to the API, which reads its content', () => {
    expect(checkImportFile({ name: 'export.dat', mimeType: 'application/octet-stream' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'statement.csv.bak' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'statement', mimeType: 'application/octet-stream' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'statement' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'photo', mimeType: 'image/jpeg' })).toEqual({ ok: false, reason: 'unsupported-type' })
  })

  it('trusts the extension over the reported type', () => {
    expect(checkImportFile({ name: 'statement.csv', mimeType: 'application/octet-stream' })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'statement.pdf', mimeType: 'application/octet-stream' })).toEqual({ ok: false, reason: 'pdf' })
  })

  it.each(['photo.jpg', 'statement.docx', 'statement.zip'])('refuses %s', (name) => {
    expect(checkImportFile({ name, mimeType: 'application/octet-stream' })).toEqual({ ok: false, reason: 'unsupported-type' })
  })

  it('accepts a ZIP MIME hint only for XLSX and still checks size and PDF routing', () => {
    const workbook = { name: 'sample.xlsx', mimeType: 'application/zip', size: 3000 }
    expect(checkImportFile(workbook)).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ ...workbook, size: 0 })).toEqual({ ok: false, reason: 'empty' })
    expect(checkImportFile({ ...workbook, size: MAX_IMPORT_FILE_BYTES + 1 })).toEqual({ ok: false, reason: 'too-large' })
    expect(checkImportFile({ ...workbook, mimeType: 'application/pdf' })).toEqual({ ok: false, reason: 'pdf' })
    for (const name of ['sample.zip', 'sample.xlsx.zip', 'sample.xls', 'sample.csv', 'sample.pdf', 'sample']) {
      expect(checkImportFile({ ...workbook, name })).toEqual({ ok: false, reason: 'unsupported-type' })
    }
  })

  it('refuses a file over the API limit', () => {
    expect(checkImportFile({ name: 'a.xlsx', size: MAX_IMPORT_FILE_BYTES })).toEqual({ ok: true, format: 'statement' })
    expect(checkImportFile({ name: 'a.xlsx', size: MAX_IMPORT_FILE_BYTES + 1 })).toEqual({ ok: false, reason: 'too-large' })
  })
})

describe('IMPORT_PICKER_MIME_TYPES', () => {
  it('lets Excel files be chosen, and a PDF for its separate upload', () => {
    expect(IMPORT_PICKER_MIME_TYPES).toEqual(expect.arrayContaining([
      'text/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/pdf',
    ]))
  })
})

describe('decideUpload', () => {
  it('imports in the format the API reports, whatever isSupportedBank says', () => {
    expect(decideUpload({ csvImportFormat: 'generic', isSupportedBank: false })).toEqual({ action: 'import' })
    expect(decideUpload({ csvImportFormat: 'bank', isSupportedBank: true })).toEqual({ action: 'import' })
  })

  it('stops on a format this build does not know', () => {
    expect(decideUpload({ csvImportFormat: 'unknown', isSupportedBank: true })).toEqual({ action: 'stop', reason: 'unknown-format' })
  })

  it('falls back to isSupportedBank on an API that reports no format', () => {
    expect(decideUpload({ isSupportedBank: true })).toEqual({ action: 'import' })
    expect(decideUpload({ isSupportedBank: false })).toEqual({ action: 'stop', reason: 'unsupported-bank' })
  })
})
