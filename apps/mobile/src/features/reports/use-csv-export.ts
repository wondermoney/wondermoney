import { useCallback, useRef, useState } from 'react'

import { noteFailure } from '@/lib/rating/run-failures'
import { untilUnlocked } from '@/lib/security/app-cover'

import { shareReportCsv } from './report-csv-export'

export type CsvExportState = Readonly<{ status: 'idle' | 'exporting' | 'error' }>
export type CsvFile = Readonly<{ csv: string; filename: string }>

/**
 * Makes a CSV when asked and hands it to the share sheet, one at a time. Closing the sheet without
 * choosing anything ends idle, like a share. `createFile` gives null when it dealt with its own
 * failure and there is nothing to share. A file that is ready while the app is locked is shared after
 * the unlock.
 */
export function useCsvExport(createFile: () => CsvFile | null | Promise<CsvFile | null>) {
  const [state, setState] = useState<CsvExportState>({ status: 'idle' })
  const exporting = useRef(false)

  const exportCsv = useCallback(async () => {
    if (exporting.current) return
    exporting.current = true
    setState({ status: 'exporting' })
    try {
      const file = await createFile()
      if (file && await untilUnlocked()) await shareReportCsv(file.csv, file.filename)
      setState({ status: 'idle' })
    } catch (error) {
      noteFailure(error)
      setState({ status: 'error' })
    } finally {
      exporting.current = false
    }
  }, [createFile])

  return { state, exportCsv }
}
