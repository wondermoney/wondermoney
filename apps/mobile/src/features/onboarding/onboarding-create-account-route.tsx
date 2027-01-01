import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native'

import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { afterAccountCreated } from '@/features/accounts/after-account-created'
import { OfflineAccountCreateScreen } from '@/features/accounts/offline-account-create-screen'
import { classifyOfflineAccountCreateFailure, useCreateOfflineAccount } from '@/features/accounts/use-create-offline-account'
import { useCreatedAccount } from '@/features/accounts/use-created-account'
import { useOfflineAccountOptions } from '@/features/accounts/use-offline-account-options'
import { useFirstScreenReady } from '@/features/root/first-screen'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { parseAccountOrigin } from './onboarding-account-origin'
import { useCompleteOnboarding } from './use-complete-onboarding'

/**
 * The manual-account activation path from onboarding. Composes the
 * same building blocks as `OfflineAccountCreateRoute` (accounts tab entry
 * point) but with onboarding-specific navigation: back goes to `/onboarding`
 * instead of `/accounts`, and a successful creation completes onboarding
 * before landing in the authenticated shell instead of `/accounts` directly.
 *
 * Onboarding completion failing after a successful account creation is not
 * treated as a creation failure — the account is real and already synced.
 * The onboarding gate is idempotent, so a user in that edge case simply sees
 * the journey again next launch (with an account already visible) rather
 * than losing their work.
 *
 * `then=import` is onboarding's "Import a statement": a statement goes into an account, so this
 * screen comes first. Manual setup also offers to open the transaction form after saving.
 */
function parseVersion(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === undefined || !/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function OnboardingCreateAccountRoute() {
  useFirstScreenReady()
  const params = useLocalSearchParams<{ version?: string; then?: string; from?: string }>()
  const version = parseVersion(params.version)
  const destination = afterAccountCreated(params.then, '/')
  // Back returns to the view this screen was opened from, not to the journey's first step.
  const from = parseAccountOrigin(params.from)
  const backTo = (from ? `/onboarding?resume=${from}` : '/onboarding') as Href
  const options = useOfflineAccountOptions()
  const manual = params.then === undefined
  const create = useCreateOfflineAccount({ returnAccountKey: manual })
  const created = useCreatedAccount()
  const completion = useCompleteOnboarding()
  const router = useRouter()
  const creating = useRef(false)
  const [handingOff, setHandingOff] = useState(false)
  // The page opened on an account without an answer stays there when the person goes on to another.
  const [resumed] = useState(create.unknownGuard !== null)
  const pending = handingOff || create.isPending || completion.isPending
  const guard = useDiscardGuard({ busy: pending })
  const goBack = () => { if (!creating.current) void guard.leave(() => router.replace(backTo)) }

  if (version === null) {
    return <InvalidVersionState onBack={goBack} />
  }

  if (options.isAccessTransition) return null
  if (!options.currencies.data && !create.unknownGuard && !resumed) {
    const invalid = options.error instanceof ApiError && options.error.code === 'invalid-response'
    return <OptionsState loading={options.isLoading} invalid={invalid} onBack={goBack} onRetry={options.refetch} />
  }

  return <OfflineAccountCreateScreen
    quickAdd
    allowAddTransaction={manual}
    currencies={options.currencies.data?.currencies ?? []}
    currencyStatus={options.currencyStatus}
    institutionStatus={options.institutionStatus}
    onRetryOptions={options.refetch}
    institutions={options.institutions.data?.accountFinancialInstitutions ?? []}
    pending={pending}
    unknownGuard={create.unknownGuard}
    onBack={goBack}
    onDirtyChange={guard.setDirty}
    onConfirm={async (payload, next) => {
      if (creating.current || pending) return null
      creating.current = true
      setHandingOff(true)
      const add = manual && next === 'transaction'
      const before = add ? undefined : created.snapshot()
      let saved
      try {
        saved = await create.mutateAsync(payload)
      } catch (error) {
        creating.current = false
        setHandingOff(false)
        return classifyOfflineAccountCreateFailure(error)
      }
      // A list diff cannot prove which account to write to. Keep the existing read-only
      // landing and import paths for older servers, but never guess a transaction target.
      const accountKey = saved?.accountKey ?? (add ? null : await created.find(before))
      try {
        await completion.mutateAsync({ version })
      } catch {
        // A confirmed account stays saved even if completing onboarding failed.
      }
      // Keep both submit actions locked until this route is replaced.
      guard.release()
      router.replace(add && accountKey !== null
        ? `/accounts/transactions/create?accountId=${accountKey}&from=onboarding` as Href
        : afterAccountCreated(params.then, '/', accountKey))
      return null
    }}
    onCheckAccounts={async () => {
      if (creating.current || pending) return
      await guard.leave(() => {
        creating.current = true
        setHandingOff(true)
        // Not awaited: without a connection the refresh waits for one, and would keep the person here.
        void create.reconcile()
        router.replace(destination)
      })
    }}
    onReadAccounts={create.readAccounts}
    onCreateAnother={create.createAnother}
  />
}

function InvalidVersionState({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <View style={styles.center}>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.foreground }]}>{t('onboarding.createAccount.invalidVersion.title')}</Text>
        <Text accessibilityRole="alert" style={[styles.helper, { color: palette.mutedForeground }]}>{t('onboarding.createAccount.invalidVersion.message')}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('onboarding.createAccount.back')} onPress={onBack} style={[styles.button, { borderColor: palette.primary }]}>
          <Text style={[styles.buttonText, { color: palette.primary }]}>{t('onboarding.createAccount.back')}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  )
}

function OptionsState({ loading, invalid, onBack, onRetry }: { loading: boolean; invalid: boolean; onBack: () => void; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  return <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}><View style={styles.center}>
    <Text accessibilityRole="header" style={[styles.title, { color: palette.foreground }]}>{loading ? t('offlineAccount.loading') : t(invalid ? 'offlineAccount.optionsInvalid' : 'offlineAccount.optionsError')}</Text>
    {!loading ? <><Text accessibilityRole="alert" style={[styles.helper, { color: palette.mutedForeground }]}>{t(invalid ? 'offlineAccount.optionsInvalidMessage' : 'offlineAccount.optionsErrorMessage')}</Text><Pressable accessibilityRole="button" accessibilityLabel={t('common.retry')} onPress={() => void onRetry()} style={[styles.button, { borderColor: palette.primary, backgroundColor: palette.primary }]}><Text style={[styles.buttonText, { color: palette.background }]}>{t('common.retry')}</Text></Pressable></> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={t('onboarding.createAccount.back')} onPress={onBack} style={[styles.button, { borderColor: palette.primary }]}><Text style={[styles.buttonText, { color: palette.primary }]}>{t('onboarding.createAccount.back')}</Text></Pressable>
  </View></SafeAreaView>
}

const styles = StyleSheet.create({ safe: { flex: 1 }, center: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', gap: themeTokens.spacing[4], padding: themeTokens.layout.screenPadding }, title: { ...textStyles.welcome }, helper: { ...textStyles.body }, button: { minHeight: themeTokens.touchTarget.minimum, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[4] }, buttonText: { ...textStyles.action } })
