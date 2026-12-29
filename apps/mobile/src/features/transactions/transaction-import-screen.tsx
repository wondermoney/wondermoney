import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'

import { ImportGuidance } from '@/features/imports/import-guidance'
import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { FormNotice } from './form-field'
import { SelectField } from './select-field'
import type { TransactionImportColumnsPhase, TransactionImportPhase } from './use-transaction-import'

export type TransactionImportAccountOption = Readonly<{ id: number; name: string }>

export type TransactionImportScreenProps = Readonly<{
  /** The column step has its own screen. */
  state: Exclude<TransactionImportPhase, TransactionImportColumnsPhase>
  accounts: readonly TransactionImportAccountOption[]
  accountsLoading: boolean
  onRetryAccounts?: () => void
  selectedAccountId: number | null
  /** The API reads this account's files in a way this build does not know. */
  formatUnknown: boolean
  /** The person can import a PDF statement on the web. */
  pdfOnWeb: boolean
  /** Looking for an unfinished import to resume; no new file until it is known. */
  checkingResume?: boolean
  onSelectAccount: (accountId: number) => void
  onPickFile: () => void | Promise<void>
  onReset: () => void
  onBack: () => void
}>

const BUSY_PHASES: ReadonlySet<TransactionImportPhase['phase']> = new Set(['uploading', 'reading', 'starting'])

export function TransactionImportScreen({
  state,
  accounts,
  accountsLoading,
  onRetryAccounts,
  selectedAccountId,
  formatUnknown,
  pdfOnWeb,
  checkingResume = false,
  onSelectAccount,
  onPickFile,
  onReset,
  onBack,
}: TransactionImportScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const busy = BUSY_PHASES.has(state.phase)

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <BackControl fallback="/accounts/transactions" onPress={onBack} disabled={busy} />
          <PageHeader title={t('transactionImport.title')} instruction={t('transactionImport.helper')} />

          {state.phase === 'idle' ? (
            <View style={styles.form}>
              {accountsLoading ? <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('transactionImport.accountsLoading')}</Text> : null}
              {onRetryAccounts ? (
                <Notice action={<Button label={t('common.retry')} onPress={onRetryAccounts} size="sm" variant="outline" />} message={t('accounts.errorTitle')} />
              ) : !accountsLoading && accounts.length === 0 ? <Text tone="muted" variant="meta">{t('transactionImport.noAccounts')}</Text> : null}
              {accounts.length > 0 ? (
                <SelectField
                  label={t('transactionImport.account')}
                  onChange={onSelectAccount}
                  options={accounts.map((account) => ({ value: account.id, label: account.name }))}
                  placeholder={t('transactionImport.chooseAccount')}
                  value={selectedAccountId}
                />
              ) : null}
              {formatUnknown ? <FormNotice tone="destructive">{t('transactionImport.unknownFormat')}</FormNotice> : accounts.length > 0 ? <Text tone="muted" variant="meta">{t('transactionImport.hint')}</Text> : null}
              <Button block icon="upload" label={t('transactionImport.chooseFile')} onPress={onPickFile} disabled={selectedAccountId === null || formatUnknown || checkingResume} />
            </View>
          ) : null}

          {busy ? (
            <View accessible accessibilityRole="progressbar" accessibilityLabel={t(`transactionImport.phases.${state.phase}`)} style={styles.progress}>
              <ActivityIndicator color={palette.mutedForeground} size="small" />
              <Text tone="muted" variant="meta">{t(`transactionImport.phases.${state.phase}`)}</Text>
            </View>
          ) : null}

          {state.phase === 'error' ? (
            <View style={styles.form}>
              <FormNotice tone="destructive">{t(state.reason === 'pdf' && pdfOnWeb ? 'transactionImport.pdfOnWeb' : `transactionImport.failures.${state.reason}`)}</FormNotice>
              {['unreadable', 'unsupported-type', 'pdf', 'unsupported-bank'].includes(state.reason) ? (
                <ImportGuidance format={state.reason === 'pdf' ? 'pdf' : 'statement'} pdfOnWeb={pdfOnWeb} />
              ) : null}
              <Button block label={t(state.reason === 'pdf' ? 'importRecovery.useCsv' : 'transactionImport.tryAgain')} onPress={onReset} />
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.spacing[6] },
  form: { gap: themeTokens.spacing[4] },
  progress: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
})
