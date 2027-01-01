import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native'

import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { afterAccountCreated } from './after-account-created'
import { OfflineAccountCreateScreen } from './offline-account-create-screen'
import { classifyOfflineAccountCreateFailure, useCreateOfflineAccount } from './use-create-offline-account'
import { useCreatedAccount } from './use-created-account'
import { useOfflineAccountOptions } from './use-offline-account-options'

export function OfflineAccountCreateRoute() {
  const params = useLocalSearchParams<{ then?: string }>()
  const destination = afterAccountCreated(params.then, '/accounts')
  const options = useOfflineAccountOptions()
  const create = useCreateOfflineAccount()
  // The new account opens on its first transactions when the list shows which one it is.
  const created = useCreatedAccount()
  const router = useRouter()
  const guard = useDiscardGuard({ busy: create.isPending })
  // The page opened on an account without an answer stays there when the person goes on to another.
  const [resumed] = useState(create.unknownGuard !== null)

  if (options.isAccessTransition) return null
  if (!options.currencies.data && !create.unknownGuard && !resumed) {
    const invalid = options.error instanceof ApiError && options.error.code === 'invalid-response'
    return <OptionsState loading={options.isLoading} invalid={invalid} onBack={() => router.replace('/accounts' as Href)} onRetry={options.refetch} />
  }

  return <OfflineAccountCreateScreen
    quickAdd={created.snapshot()?.length === 0}
    currencies={options.currencies.data?.currencies ?? []}
    currencyStatus={options.currencyStatus}
    institutionStatus={options.institutionStatus}
    onRetryOptions={options.refetch}
    institutions={options.institutions.data?.accountFinancialInstitutions ?? []}
    pending={create.isPending}
    unknownGuard={create.unknownGuard}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/accounts' as Href))}
    onConfirm={async (payload) => {
      try {
        const before = created.snapshot()
        await create.mutateAsync(payload)
        guard.release()
        const accountKey = await created.find(before)
        router.replace(afterAccountCreated(params.then, '/accounts', accountKey))
        return null
      } catch (error) {
        return classifyOfflineAccountCreateFailure(error)
      }
    }}
    onCheckAccounts={async () => {
      // Not awaited: without a connection the refresh waits for one, and the list shows its own state.
      void create.reconcile()
      await guard.leave(() => router.replace(destination))
    }}
    onReadAccounts={create.readAccounts}
    onCreateAnother={create.createAnother}
  />
}

function OptionsState({ loading, invalid, onBack, onRetry }: { loading: boolean; invalid: boolean; onBack: () => void; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  return <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}><View style={styles.center}>
    <Text accessibilityRole="header" style={[styles.title, { color: palette.foreground }]}>{loading ? t('offlineAccount.loading') : t(invalid ? 'offlineAccount.optionsInvalid' : 'offlineAccount.optionsError')}</Text>
    {!loading ? <><Text accessibilityRole="alert" style={[styles.helper, { color: palette.mutedForeground }]}>{t(invalid ? 'offlineAccount.optionsInvalidMessage' : 'offlineAccount.optionsErrorMessage')}</Text><Pressable accessibilityRole="button" accessibilityLabel={t('common.retry')} onPress={() => void onRetry()} style={[styles.button, { borderColor: palette.primary, backgroundColor: palette.primary }]}><Text style={[styles.buttonText, { color: palette.background }]}>{t('common.retry')}</Text></Pressable></> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={t('offlineAccount.back')} onPress={onBack} style={[styles.button, { borderColor: palette.primary }]}><Text style={[styles.buttonText, { color: palette.primary }]}>{t('offlineAccount.back')}</Text></Pressable>
  </View></SafeAreaView>
}

const styles = StyleSheet.create({ safe: { flex: 1 }, center: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', gap: themeTokens.spacing[4], padding: themeTokens.layout.screenPadding }, title: { ...textStyles.title }, helper: { ...textStyles.body }, button: { minHeight: themeTokens.touchTarget.minimum, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[4] }, buttonText: { ...textStyles.action } })
