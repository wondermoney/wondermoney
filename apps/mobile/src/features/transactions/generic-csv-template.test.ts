import Papa from 'papaparse'

import { buildGenericCsvTemplate, GENERIC_CSV_COLUMNS } from './generic-csv-template'

describe('buildGenericCsvTemplate', () => {
  const parse = (csv: string) => Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ''), { header: true, skipEmptyLines: true })

  it('has exactly the columns the API accepts, and example rows with the instance\'s type codes', () => {
    const parsed = parse(buildGenericCsvTemplate([{ transactionTypeKey: 3, name: 'PAYMENT' }, { transactionTypeKey: 8, name: 'DEPOSIT' }]))
    expect(parsed.meta.fields).toEqual([...GENERIC_CSV_COLUMNS])
    expect(parsed.data.map((row) => row.transactionTypeKey)).toEqual(['3', '8'])
    expect(parsed.data.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date ?? ''))).toBe(true)
  })

  it('is only the header when the type codes are not known', () => {
    const parsed = parse(buildGenericCsvTemplate())
    expect(parsed.meta.fields).toEqual([...GENERIC_CSV_COLUMNS])
    expect(parsed.data).toEqual([])
  })

  it('starts with a BOM so spreadsheet apps read it as UTF-8', () => {
    expect(buildGenericCsvTemplate().startsWith('﻿')).toBe(true)
  })
})
