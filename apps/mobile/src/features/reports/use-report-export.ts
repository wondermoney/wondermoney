import { useCallback } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'

import { createReportCsvEndpoint, type ReportFilters, type ReportSlug } from './reports-contract'
import { type CsvExportState, useCsvExport } from './use-csv-export'

export type ReportExportState = CsvExportState

export function useReportExport(slug: ReportSlug, filters: ReportFilters) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useReportExport requires an authenticated runtime')

  const createFile = useCallback(async () => {
    const now = new Date()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    const day = String(now.getDate()).padStart(2, '0')
    try {
      const csv = await runtime.apiClient.readRaw(createReportCsvEndpoint(slug, filters))
      return { csv, filename: `${slug}-${now.getFullYear()}-${month}-${day}.csv` }
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'mfa-required')) throw error
      noteFailure(error)
      blockAccess('mfa-required')
      return null
    }
  }, [runtime, blockAccess, slug, filters])

  return useCsvExport(createFile)
}
