import { useCallback, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'

import { shareReportCsv } from './report-csv-export'
import { createReportCsvEndpoint, type ReportFilters, type ReportSlug } from './reports-contract'

export type ReportExportState = Readonly<{ status: 'idle' | 'exporting' | 'error' }>

export function useReportExport(slug: ReportSlug, filters: ReportFilters) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useReportExport requires an authenticated runtime')
  const [state, setState] = useState<ReportExportState>({ status: 'idle' })
  const exporting = useRef(false)

  const exportCsv = useCallback(async () => {
    if (exporting.current) return
    exporting.current = true
    setState({ status: 'exporting' })
    try {
      const now = new Date()
      const month = String(now.getMonth() + 1).padStart(2, '0')
      const day = String(now.getDate()).padStart(2, '0')
      const csv = await runtime.apiClient.readRaw(createReportCsvEndpoint(slug, filters))
      await shareReportCsv(csv, `${slug}-${now.getFullYear()}-${month}-${day}.csv`)
      setState({ status: 'idle' })
    } catch (error) {
      noteFailure(error)
      if (error instanceof ApiError && error.code === 'mfa-required') {
        blockAccess('mfa-required')
        setState({ status: 'idle' })
      } else setState({ status: 'error' })
    } finally {
      exporting.current = false
    }
  }, [runtime, blockAccess, slug, filters])

  return { state, exportCsv }
}
