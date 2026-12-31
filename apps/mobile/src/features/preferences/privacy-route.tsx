import { type Href, usePreventRemove, useRouter } from 'expo-router'

import { useAccountDeletion } from '@/features/security/use-account-deletion'
import { useDataExportSection } from '@/features/security/use-data-export-section'

import { PrivacyScreen } from './privacy-screen'

export function PrivacyRoute() {
  const router = useRouter()
  const deletion = useAccountDeletion()
  const dataExport = useDataExportSection()

  // A deletion in flight must not be interrupted by a back gesture.
  usePreventRemove(deletion.pending)

  return (
    <PrivacyScreen
      dataExport={dataExport}
      deletion={deletion}
      onBack={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/more' as unknown as Href)
      }}
    />
  )
}
