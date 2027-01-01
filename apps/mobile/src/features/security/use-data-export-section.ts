import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { useHousehold } from '@/features/household/use-household'
import { openExportDownloadOrAlert } from '@/features/more/open-external'
import { untilUnlocked } from '@/lib/security/app-cover'
import { useConfirmedFeature } from '@/lib/server/use-instance'

import type { DataExportFailure, DataExportSectionProps } from './data-export-section'
import { classifyDataExportFailure, isDataExportPreparing, useLatestDataExport, useStartDataExport } from './use-data-export'

/** Everything Settings › Privacy › Export your data needs: the latest export, starting one and its download. */
export function useDataExportSection(): DataExportSectionProps {
  const { t, i18n } = useTranslation()
  const server = useServerSwitch()?.apiBaseUrl ?? null
  // Exports are offered where the server stores them; without storage they are made on the web.
  const available = useConfirmedFeature((features) => features.fileStorage)
  const latestExport = useLatestDataExport(available)
  const startExport = useStartDataExport()
  const [failure, setFailure] = useState<DataExportFailure | null>(null)
  const household = useHousehold().data
  // The API restores for the household's owner only, and needs the same file storage.
  const isOwner = household?.members.some((member) => member.appuserKey === household.viewerAppuserKey && member.role === 'owner') === true
  const latest = latestExport.data ?? null
  const ready = latest?.status === 'ready' && latest.downloadUrl !== null

  return {
    available,
    canRestore: available && isOwner,
    status: isDataExportPreparing(latest) ? 'preparing' : ready ? 'ready' : latest?.status === 'failed' ? 'failed' : 'idle',
    readyUntil: ready && latest.expiresAt ? new Date(latest.expiresAt).toLocaleString(i18n.language) : null,
    protectedExport: latest?.encrypted === true,
    starting: startExport.isPending,
    failure,
    onStart: async (password) => {
      setFailure(null)
      try {
        await startExport.mutateAsync(password === undefined ? {} : { password })
        return true
      } catch (error) {
        setFailure(classifyDataExportFailure(error))
        return false
      }
    },
    onDownload: async () => {
      if (!ready || latestExport.isFetching) return
      try {
        // The archive can outlive its signed URL. Get a fresh one for the export shown.
        const { data: current } = await latestExport.refetch({ throwOnError: true })
        if (current?.id !== latest.id || current.status !== 'ready' || !current.downloadUrl) {
          Alert.alert(t('security.dataExport.openFailedTitle'))
          return
        }
        if (!(await untilUnlocked())) return
        await openExportDownloadOrAlert(current.downloadUrl, server, t)
      } catch {
        Alert.alert(t('security.dataExport.openFailedTitle'))
      }
    },
  }
}
