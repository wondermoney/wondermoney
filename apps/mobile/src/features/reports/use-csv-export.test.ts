import { act, renderHook } from '@testing-library/react-native'

import { coverApp, pageGone, runWaiting } from '@/lib/security/app-cover'

import { shareReportCsv } from './report-csv-export'
import { useCsvExport } from './use-csv-export'

jest.mock('./report-csv-export', () => ({ shareReportCsv: jest.fn(async () => undefined) }))

const createFile = async () => ({ csv: 'a,b', filename: 'report.csv' })

beforeEach(() => { jest.mocked(shareReportCsv).mockClear() })

/** The export is under way when the app locks, and its file is ready after that. */
async function exportWhileLocked() {
  const { result } = await renderHook(() => useCsvExport(createFile))
  const uncover = coverApp()
  let done!: Promise<void>
  await act(async () => { done = result.current.exportCsv() })
  expect(shareReportCsv).not.toHaveBeenCalled()
  expect(result.current.state.status).toBe('exporting')
  return { result, uncover, done }
}

it('opens the share sheet for a file that was ready while the app was locked after the unlock', async () => {
  const { result, uncover, done } = await exportWhileLocked()
  await act(async () => { uncover(); runWaiting(); await done })
  expect(shareReportCsv).toHaveBeenCalledWith('a,b', 'report.csv')
  expect(result.current.state.status).toBe('idle')
})

it('shares nothing, and ends, when the page goes away while the app is locked', async () => {
  const { result, uncover, done } = await exportWhileLocked()
  await act(async () => { pageGone(); uncover(); await done })
  expect(shareReportCsv).not.toHaveBeenCalled()
  expect(result.current.state.status).toBe('idle')
})
