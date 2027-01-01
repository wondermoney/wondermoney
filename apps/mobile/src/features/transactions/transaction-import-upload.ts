import { UploadType } from 'expo-file-system'

import { ApiError } from '@/lib/api/errors'
import { uploadFile } from '@/lib/api/file-upload'

/**
 * Puts the raw bytes to a presigned URL with the signed content type for CSV or PDF.
 * Isolated in its own module, mirroring
 * portfolio-import-upload.ts, so tests can mock it without touching the native File System.
 */
export async function uploadTransactionImportFile(fileUri: string, uploadUrl: string, contentType: 'text/csv' | 'application/pdf' = 'text/csv'): Promise<void> {
  const result = await uploadFile(fileUri, uploadUrl, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: { 'Content-Type': contentType },
  })
  if (result.status < 200 || result.status >= 300) throw new ApiError('http', result.status)
}
