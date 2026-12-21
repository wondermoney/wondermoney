import { randomUUID } from 'expo-crypto'
import { Directory, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

/**
 * Writes already-fetched CSV text to a cache file and hands it to the OS share sheet. Isolated in
 * its own module (mirroring portfolio-import-upload.ts's isolation of raw native-module mechanics)
 * so tests can mock it without touching the real filesystem or share sheet.
 */
export async function shareReportCsv(csv: string, filename: string): Promise<void> {
  const available = await Sharing.isAvailableAsync()
  if (!available) throw new Error('Sharing is not available on this device.')

  // Exports of different periods can have the same visible name. Give each share its own file.
  const directory = new Directory(Paths.cache, `report-${randomUUID()}`)
  directory.create()
  try {
    const file = directory.createFile(filename, 'text/csv')
    file.write(csv)
    await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' })
  } catch (error) {
    try { directory.delete() } catch { /* Preserve the original export failure. */ }
    throw error
  }
}
