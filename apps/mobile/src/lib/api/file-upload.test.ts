import { ApiError } from './errors'
import { uploadFile } from './file-upload'
import { FILE_UPLOAD_LIMIT_MS } from './request-limits'

const mockUpload = jest.fn()
jest.mock('expo-file-system', () => ({ File: class { upload = mockUpload } }))

describe('a file sent straight to storage', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockUpload.mockReset()
  })
  afterEach(() => jest.useRealTimers())

  it('ends as a lost connection when storage never answers, and stops sending', async () => {
    mockUpload.mockReturnValue(new Promise(() => undefined))
    const upload = uploadFile('file:///a.csv', 'https://storage.example.test/put', { httpMethod: 'PUT' })
    const outcome = expect(upload).rejects.toEqual(new ApiError('network'))
    const { signal } = mockUpload.mock.calls[0][1] as { signal: AbortSignal }
    await jest.advanceTimersByTimeAsync(FILE_UPLOAD_LIMIT_MS - 1)
    expect(signal.aborted).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    await outcome
    expect(signal.aborted).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('passes on what storage answers', async () => {
    mockUpload.mockResolvedValue({ status: 200 })
    await expect(uploadFile('file:///a.csv', 'https://storage.example.test/put', { httpMethod: 'PUT' })).resolves.toEqual({ status: 200 })
    expect(jest.getTimerCount()).toBe(0)
  })
})
