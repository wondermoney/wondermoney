import { shareReportCsv } from './report-csv-export'

const mockIsAvailableAsync = jest.fn()
const mockShareAsync = jest.fn()
jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockIsAvailableAsync(),
  shareAsync: (...args: unknown[]) => mockShareAsync(...args),
}))

let mockNumber = 0
jest.mock('expo-crypto', () => ({ randomUUID: () => String(++mockNumber) }))

const mockCreateDirectory = jest.fn()
const mockDeleteDirectory = jest.fn()
const mockWrite = jest.fn()
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  Directory: jest.fn().mockImplementation((_dir: unknown, folder: string) => ({
    create: mockCreateDirectory,
    delete: mockDeleteDirectory,
    createFile: (filename: string) => ({ uri: `file:///cache/${folder}/${filename}`, write: mockWrite }),
  })),
}))

describe('shareReportCsv', () => {
  beforeEach(() => {
    mockIsAvailableAsync.mockReset().mockResolvedValue(true)
    mockShareAsync.mockReset().mockResolvedValue(undefined)
    mockCreateDirectory.mockReset()
    mockDeleteDirectory.mockReset()
    mockWrite.mockReset()
    mockNumber = 0
  })

  it('creates a separate cache directory, writes the CSV and shares the visible filename', async () => {
    await shareReportCsv('month,net\n2026-08,500', 'cashflow-2026-08-11.csv')
    expect(mockCreateDirectory).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledWith('month,net\n2026-08,500')
    expect(mockShareAsync).toHaveBeenCalledWith('file:///cache/report-1/cashflow-2026-08-11.csv', {
      mimeType: 'text/csv', UTI: 'public.comma-separated-values-text',
    })
  })

  it('shares two same-day exports through different files with the same visible name', async () => {
    await Promise.all([
      shareReportCsv('first period', 'cashflow-2026-08-11.csv'),
      shareReportCsv('second period', 'cashflow-2026-08-11.csv'),
    ])
    const uris = mockShareAsync.mock.calls.map(([uri]) => String(uri))
    expect(uris).toHaveLength(2)
    expect(new Set(uris).size).toBe(2)
    expect(uris.map((uri) => uri.split('/').at(-1))).toEqual(['cashflow-2026-08-11.csv', 'cashflow-2026-08-11.csv'])
    expect(mockDeleteDirectory).not.toHaveBeenCalled()
  })

  it('cleans up only the failed export when the share sheet rejects it', async () => {
    mockShareAsync.mockRejectedValueOnce(new Error('Share unavailable'))
    await expect(shareReportCsv('a,b', 'report.csv')).rejects.toThrow('Share unavailable')
    expect(mockDeleteDirectory).toHaveBeenCalledTimes(1)
  })

  it('throws without writing or sharing when the OS share sheet is unavailable', async () => {
    mockIsAvailableAsync.mockResolvedValue(false)
    await expect(shareReportCsv('a,b', 'report.csv')).rejects.toThrow('Sharing is not available on this device.')
    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockShareAsync).not.toHaveBeenCalled()
  })
})
