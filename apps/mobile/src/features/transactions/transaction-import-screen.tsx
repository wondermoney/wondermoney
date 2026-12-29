import { useState } from 'react'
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
import { useResendVerificationEmail } from '@/features/auth/use-resend-verification-email'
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
  pdf?: { maxBytes: number; maxPages: number } | null
  pickedPdf?: { name: string; size: number } | null
  onReadPdf?: () => Promise<void>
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
  pdf,
  pickedPdf,
  onReadPdf,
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

          {state.phase === 'idle' && pdf && pickedPdf && onReadPdf ? (
            <View style={styles.form}>
              <Text variant="metaStrong">{pickedPdf.name}</Text>
              {pickedPdf.size <= 0 || pickedPdf.size > pdf.maxBytes ? (
                <FormNotice tone="destructive">{t(pickedPdf.size <= 0 ? 'transactionImport.failures.unreadable' : 'transactionImport.failures.pdf-size')}</FormNotice>
              ) : (
                <>
                  <Text variant="meta">{t('transactionImport.pdfConsent')}</Text>
                  <Text tone="muted" variant="label">{t('transactionImport.pdfLimits', { pages: pdf.maxPages, size: pdf.maxBytes / (1024 * 1024) })}</Text>
                  <Button block label={t('transactionImport.readPdf')} onPress={onReadPdf} testID="read-pdf" />
                </>
              )}
              <Button block label={t('transactionImport.importAnother')} onPress={onReset} variant="ghost" />
            </View>
          ) : state.phase === 'idle' ? (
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
              {pdf && !formatUnknown ? <Text tone="muted" variant="meta">{t('transactionImport.pdfHint')}</Text> : null}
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
              <FormNotice tone="destructive">{t(`transactionImport.failures.${state.reason}`)}</FormNotice>
              {state.reason === 'pdf-verify' ? <VerifyPdfEmail /> : null}
              {['unreadable', 'unsupported-type', 'pdf', 'unsupported-bank'].includes(state.reason) ? (
                <ImportGuidance format={state.reason === 'pdf' ? 'pdf' : 'statement'} />
              ) : null}
              <Button block label={t(state.reason === 'pdf' ? 'importRecovery.useCsv' : 'transactionImport.tryAgain')} onPress={onReset} />
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

function VerifyPdfEmail() {
  const { t } = useTranslation()
  const resend = useResendVerificationEmail()
  const [hasSent, setHasSent] = useState(false)
  const sent = resend.data?.status === 'sent'
  const failed = !resend.isPending && !sent && (resend.isError || resend.data !== undefined)
  const label = resend.isPending
    ? t('columnMatch.verifyEmail.sending')
    : t(hasSent || sent ? 'columnMatch.verifyEmail.resend' : 'columnMatch.verifyEmail.send')
  return (
    <>
      {sent ? <Text accessibilityRole="alert" variant="meta">{t('columnMatch.verifyEmail.sent')}</Text> : null}
      {failed ? <Text accessibilityRole="alert" variant="meta">{t('columnMatch.verifyEmail.failed')}</Text> : null}
      <Button
        block
        variant="outline"
        loading={resend.isPending}
        label={label}
        onPress={() => resend.mutate(undefined, { onSuccess: (result) => { if (result.status === 'sent') setHasSent(true) } })}
      />
    </>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.spacing[6] },
  form: { gap: themeTokens.spacing[4] },
  progress: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
})
