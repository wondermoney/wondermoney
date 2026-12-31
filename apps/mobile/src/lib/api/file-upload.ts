import { File, type UploadOptions } from 'expo-file-system'

import { DeadlineExceededError, withDeadline } from '../async/with-deadline'
import { ApiError } from './errors'
import { FILE_UPLOAD_LIMIT_MS } from './request-limits'

/**
 * Sends one file straight to storage, outside the API client. Storage that never answers ends as
 * a lost connection. Nothing is recorded until the API is told of the file, so sending it again
 * is safe.
 */
export async function uploadFile(fileUri: string, url: string, options: Omit<UploadOptions, 'signal'>) {
  const controller = new AbortController()
  try {
    return await withDeadline(new File(fileUri).upload(url, { ...options, signal: controller.signal }), FILE_UPLOAD_LIMIT_MS)
  } catch (error: unknown) {
    if (!(error instanceof DeadlineExceededError)) throw error
    controller.abort()
    throw new ApiError('network')
  }
}
