import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'

import { type NoAccountOption, NoAccountOptionList } from './no-account-options'

/**
 * Web's `EmptyAccountActions`: an account added by hand that holds no transaction yet, with the
 * ways to fill it as one list, an icon and one line each. Add a transaction, import a statement,
 * or connect the bank instead. Each shows only when its handler is given: the import's caller
 * passes one only when the server stores files, and every action writes, so the screen passes
 * none to someone who cannot change the account (a household viewer, or a share to view only).
 */
export function EmptyAccountActions({ onAdd, onImport, onConnectBank, pdfAvailable }: { pdfAvailable?: boolean; onAdd?: () => void; onImport?: () => void; onConnectBank?: () => void }) {
  const { t } = useTranslation()
  const options: NoAccountOption[] = []
  function addOption(key: 'add' | 'import' | 'connect', icon: NoAccountOption['icon'], action?: () => void) {
    if (!action) return
    const hint = key === 'import' && pdfAvailable ? 'importPdfHint' : `${key}Hint`
    options.push({
      key, icon, label: t(`accountDetail.emptyManual.${key}`), hint: t(`accountDetail.emptyManual.${hint}`),
      onPress: () => {
        captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'empty_account_actions', action: 'clicked', choice: key })
        action()
      },
    })
  }
  addOption('add', 'pencil', onAdd)
  addOption('import', 'file-text', onImport)
  addOption('connect', 'landmark', onConnectBank)

  useTrackNudgeShown('empty_account_actions', options.length > 0)
  if (options.length === 0) return null
  return (
    <View style={styles.section} testID="account-first-transactions">
      <Text accessibilityRole="header" variant="metaStrong">{t('accountDetail.emptyManual.title')}</Text>
      <NoAccountOptionList options={options} testID="empty-account-actions" />
    </View>
  )
}

const styles = StyleSheet.create({ section: { gap: themeTokens.spacing[2] } })
