import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import { type NoAccountOption, NoAccountOptionList } from './no-account-options'

/**
 * Web's `EmptyAccountActions`: an account added by hand that holds no transaction yet, with the
 * ways to fill it as one list, an icon and one line each. Import a statement, add a transaction,
 * or connect the bank instead. Each shows only when its handler is given: the import's caller
 * passes one only when the server stores files, and every action writes, so the screen passes
 * none to someone who cannot change the account (a household viewer, or a share to view only).
 */
export function EmptyAccountActions({ onAdd, onImport, onConnectBank }: { onAdd?: () => void; onImport?: () => void; onConnectBank?: () => void }) {
  const { t } = useTranslation()
  const options: NoAccountOption[] = [
    ...(onImport ? [{ key: 'import', icon: 'file-text' as const, label: t('accountDetail.emptyManual.import'), hint: t('accountDetail.emptyManual.importHint'), onPress: onImport }] : []),
    ...(onAdd ? [{ key: 'add', icon: 'pencil' as const, label: t('accountDetail.emptyManual.add'), hint: t('accountDetail.emptyManual.addHint'), onPress: onAdd }] : []),
    ...(onConnectBank ? [{ key: 'connect', icon: 'landmark' as const, label: t('accountDetail.emptyManual.connect'), hint: t('accountDetail.emptyManual.connectHint'), onPress: onConnectBank }] : []),
  ]
  if (options.length === 0) return null
  return (
    <View style={styles.section} testID="account-first-transactions">
      <Text accessibilityRole="header" variant="metaStrong">{t('accountDetail.emptyManual.title')}</Text>
      <NoAccountOptionList options={options} testID="empty-account-actions" />
    </View>
  )
}

const styles = StyleSheet.create({ section: { gap: themeTokens.spacing[2] } })
