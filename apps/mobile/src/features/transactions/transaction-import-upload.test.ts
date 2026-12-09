import { ApiError } from '@/lib/api/errors'

import { uploadTransactionImportFile } from './transaction-import-upload'

const mockUpload = jest.fn()
jest.mock('expo-file-system', () => ({
  File: class { upload = mockUpload },
  UploadType: { BINARY_CONTENT: 0 },
}))

describe('statement file upload errors', () => {
  it('keeps only a typed HTTP classification and status from a rejected storage PUT', async () => {
    mockUpload.mockResolvedValueOnce({ status: 403, body: 'private statement', headers: { location: 'https://storage.example/private' } })
    await expect(uploadTransactionImportFile('file:///private.csv', 'https://storage.example/put')).rejects.toEqual(new ApiError('http', 403))
  })

  it('still accepts successful storage PUTs', async () => {
    mockUpload.mockResolvedValueOnce({ status: 200 })
    await expect(uploadTransactionImportFile('file:///private.csv', 'https://storage.example/put')).resolves.toBeUndefined()
  })
})
