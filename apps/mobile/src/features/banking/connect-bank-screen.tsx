import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useCardViewport, useSetupImpression } from '@/lib/telemetry/use-card-viewport'
import { themeTokens, type Palette } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { BankSetupNavigation } from './bank-setup-navigation'
import type { BankLinkGuidance } from './bank-link-credential-policy'
import { ENABLE_BANKING_SETUP_STEP, ENABLE_BANKING_SETUP_STEPS, enableBankingSetupStepNumber } from './enable-banking-setup-view-model'
import type { BankInstitutionRow } from './institutions-view-model'
import { filterBankInstitutions } from './institutions-view-model'
import { startBankConnectionFailureMessageKey, type StartBankConnectionFailure } from './use-start-bank-connection'


export type ConnectBankScreenState =
  | { status: 'access-transition' }
  | { status: 'loading' }
  | { status: 'invalid-response' }
  /** Enable Banking refuses the household's application: not active, or not activated yet. */
  | { status: 'application-inactive' }
  | { status: 'error' }
  | { status: 'loaded'; rows: readonly BankInstitutionRow[] }

export type ConnectBankScreenProps = {
  state: ConnectBankScreenState
  pendingBankId: string | null
  startFailure: StartBankConnectionFailure | null
  measureInactive?: boolean
  /** The Enable Banking key was set up just now: the bank list is the setup's last step. */
  keyActivated?: boolean
  /**
   * What to say before the list when the person links with their own Enable Banking key
   * (`resolveBankLinkGuidance`); null or absent says nothing.
   */
  guidance?: BankLinkGuidance | null
  /** The last attempt to open Enable Banking found no browser to take it. */
  openFailed?: boolean
  /** Opens Enable Banking's applications page, for “Link accounts”. */
  onOpenEnableBanking?: () => void
  onboardingVersion?: number | null
  onBack: () => void
  onRetry: () => void | Promise<void>
  onSelectBank: (row: BankInstitutionRow) => void
}

// A fresh display starts when the error comes back after clearing. Focus changes
// and scrolling away leave the same display in place.
function useInactiveNotice(active: boolean, eligible: boolean) {
  const display = useMemo(() => active ? {} : null, [active])
  const viewport = useCardViewport({ display })
  useSetupImpression('bank_app_inactive_notice', display, eligible && viewport.inView)
  return viewport
}

export function ConnectBankScreen({ measureInactive = false, onboardingVersion, state, pendingBankId, startFailure, keyActivated = false, guidance = null, openFailed = false, onOpenEnableBanking, onBack, onRetry, onSelectBank }: ConnectBankScreenProps) {
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  const [query, setQuery] = useState('')
  const starting = pendingBankId !== null
  const listInactive = state.status === 'application-inactive'
  const startInactive = startFailure === 'application-inactive' && state.status !== 'access-transition'
  const listNotice = useInactiveNotice(listInactive, measureInactive)
  const startNotice = useInactiveNotice(startInactive, measureInactive)

  if (state.status === 'access-transition') return null

  const filtered = state.status === 'loaded' ? filterBankInstitutions(state.rows, query) : []

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView
        contentContainerStyle={styles.content}
        onLayout={event => {
          listNotice.onLayout(event)
          startNotice.onLayout(event)
        }}
        onScroll={event => {
          listNotice.onScroll(event)
          startNotice.onScroll(event)
        }}
      >
        <View style={styles.page}>
          <BankSetupNavigation disabled={starting} onBack={onBack} onboardingVersion={onboardingVersion} />
          <PageHeader palette={palette} title={t('banking.connect.heading')} instruction={t('banking.connect.helper')} />

          {keyActivated ? (
            // The setup's last step: choosing the bank (enable-banking-setup-view-model.ts).
            <View style={styles.heading}>
              <Text allowFontScaling style={[styles.meta, { color: palette.mutedForeground }]}>
                {t('banking.keySetup.stepOf', { number: enableBankingSetupStepNumber(ENABLE_BANKING_SETUP_STEP.chooseBank), total: ENABLE_BANKING_SETUP_STEPS.length })}
              </Text>
              <Text accessibilityRole="header" allowFontScaling style={[styles.institution, { color: palette.foreground }]}>
                {t(`banking.keySetup.steps.${ENABLE_BANKING_SETUP_STEP.chooseBank}`)}
              </Text>
            </View>
          ) : null}

          {keyActivated ? (
            <View style={[styles.notice, { borderColor: palette.border }]}>
              <Text accessibilityLiveRegion="polite" allowFontScaling style={[styles.noticeBody, { color: palette.foreground }]}>
                {t('banking.connect.activated')}
              </Text>
            </View>
          ) : null}

          {startFailure ? (
            <View onLayout={startInactive ? startNotice.onCardLayout : undefined} style={[styles.notice, { borderColor: palette.border, backgroundColor: palette.muted }]}>
              <Text accessibilityRole="alert" allowFontScaling style={[styles.noticeBody, { color: palette.foreground }]}>
                {t(startBankConnectionFailureMessageKey(startFailure))}
              </Text>
            </View>
          ) : null}

          {guidance && state.status === 'loaded' ? (
            <View testID="bank-link-guidance" style={[styles.notice, { borderColor: palette.border }]}>
              <Text accessibilityRole="header" allowFontScaling style={[styles.noticeTitle, { color: palette.foreground }]}>
                {t(`banking.connect.guidance.${GUIDANCE_COPY[guidance]}.title`)}
              </Text>
              <Text allowFontScaling style={[styles.noticeBody, { color: palette.mutedForeground }]}>
                {t(`banking.connect.guidance.${GUIDANCE_COPY[guidance]}.message`)}
              </Text>
              {onOpenEnableBanking ? (
                <View style={styles.guidanceAction}>
                  <Button icon="external-link" label={t('banking.connect.guidance.open')} onPress={onOpenEnableBanking} variant="outline" />
                </View>
              ) : null}
              {openFailed ? (
                <Text accessibilityRole="alert" allowFontScaling style={[styles.noticeBody, { color: palette.foreground }]}>
                  {t('banking.keySetup.openFailed')}
                </Text>
              ) : null}
            </View>
          ) : null}

          {state.status === 'loaded' ? (
            <TextInput
              accessibilityLabel={t('banking.connect.searchLabel')}
              placeholder={t('banking.connect.searchLabel')}
              placeholderTextColor={palette.mutedForeground}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.search, { color: palette.foreground, borderColor: palette.border, backgroundColor: palette.card }]}
            />
          ) : null}

          {state.status === 'loading' ? (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={t('banking.connect.loading')}
              style={styles.loading}
            >
              <View style={[styles.skeleton, { width: 260, height: 20, backgroundColor: palette.muted }]} />
              <View style={[styles.skeleton, { width: 320, height: 20, backgroundColor: palette.muted }]} />
            </View>
          ) : null}

          {listInactive ? (
            <View onLayout={listNotice.onCardLayout} style={[styles.notice, { borderColor: palette.border, backgroundColor: palette.muted }]}>
              <Text accessibilityRole="alert" allowFontScaling style={[styles.noticeTitle, { color: palette.foreground }]}>
                {t('banking.connect.applicationInactive.title')}
              </Text>
              <Text allowFontScaling style={[styles.noticeBody, { color: palette.mutedForeground }]}>
                {t('banking.connect.applicationInactive.message')}
              </Text>
            </View>
          ) : null}

          {state.status === 'error' || state.status === 'invalid-response' ? (
            <View style={[styles.notice, { borderColor: palette.border, backgroundColor: palette.muted }]}>
              <Text accessibilityRole="alert" allowFontScaling style={[styles.noticeTitle, { color: palette.foreground }]}>
                {t(state.status === 'invalid-response' ? 'banking.connect.invalidResponse.title' : 'banking.connect.error.title')}
              </Text>
              <Text allowFontScaling style={[styles.noticeBody, { color: palette.mutedForeground }]}>
                {t(state.status === 'invalid-response' ? 'banking.connect.invalidResponse.message' : 'banking.connect.error.message')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common.retry')}
                onPress={() => void onRetry()}
                style={({ pressed }) => [
                  styles.retry,
                  { borderColor: palette.primary, backgroundColor: palette.primary },
                  pressed && styles.pressed,
                ]}
              >
                <Text allowFontScaling style={[styles.retryLabel, { color: palette.background }]}>
                  {t('common.retry')}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {state.status === 'loaded' ? (
            filtered.length === 0 ? (
              <Text allowFontScaling style={[styles.empty, { color: palette.mutedForeground }]}>
                {t(state.rows.length === 0 ? 'banking.connect.empty' : 'banking.connect.noMatches')}
              </Text>
            ) : (
              <View style={styles.list}>
                {filtered.map((row, index) => (
                  <BankRow
                    key={row.id}
                    row={row}
                    palette={palette}
                    separated={index > 0}
                    starting={starting}
                    isPending={pendingBankId === row.id}
                    onPress={() => onSelectBank(row)}
                  />
                ))}
              </View>
            )
          ) : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/** The copy under `banking.connect.guidance` for each guidance. */
const GUIDANCE_COPY = {
  'first-bank': 'firstBank',
  'more-banks': 'moreBanks',
} as const satisfies Record<BankLinkGuidance, string>

function BankRow({ row, palette, separated, starting, isPending, onPress }: {
  row: BankInstitutionRow
  palette: Palette
  separated: boolean
  starting: boolean
  isPending: boolean
  onPress: () => void
}) {
  const { t } = useTranslation()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('banking.connect.selectLabel', { name: row.name })}
      accessibilityState={{ disabled: starting, busy: isPending }}
      disabled={starting}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderColor: palette.border },
        separated && { borderTopWidth: 1, borderTopColor: palette.border },
        starting && styles.rowDisabled,
        pressed && !starting && styles.pressed,
      ]}
    >
      <Text allowFontScaling style={[styles.institution, { color: palette.foreground }]}>
        {row.name}
      </Text>
      {isPending ? (
        <Text allowFontScaling style={[styles.meta, { color: palette.mutedForeground }]}>
          {t('banking.connect.starting', { name: row.name })}
        </Text>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding },
  page: {
    ...pageColumn,
    gap: themeTokens.layout.blockGap,
  },
  back: {
    minHeight: themeTokens.touchTarget.minimum,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: themeTokens.spacing[3],
  },
  backLabel: { ...textStyles.bodyStrong },
  heading: { gap: themeTokens.spacing[2] },
  title: { ...textStyles.title },
  helper: { ...textStyles.body },
  search: { ...textStyles.input, minHeight: themeTokens.touchTarget.minimum, borderWidth: 1, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[4] },
  loading: { gap: themeTokens.spacing[3] },
  skeleton: { borderRadius: themeTokens.radius.sm },
  notice: {
    borderWidth: 1,
    borderRadius: themeTokens.radius.lg,
    padding: themeTokens.spacing[4],
    gap: themeTokens.spacing[3],
  },
  noticeTitle: { ...textStyles.action },
  noticeBody: { ...textStyles.body },
  guidanceAction: { alignSelf: 'flex-start' },
  retry: {
    minHeight: themeTokens.touchTarget.minimum,
    alignSelf: 'flex-start',
    paddingHorizontal: themeTokens.spacing[4],
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: themeTokens.radius.md,
  },
  retryLabel: { ...textStyles.action },
  empty: { ...textStyles.body },
  list: {
    width: '100%',
    gap: 0,
  },
  row: {
    width: '100%',
    minHeight: themeTokens.touchTarget.minimum,
    padding: themeTokens.spacing[4],
    gap: themeTokens.spacing[1],
    justifyContent: 'center',
  },
  rowDisabled: { opacity: 0.5 },
  institution: { ...textStyles.section },
  meta: { ...textStyles.meta },
  pressed: { opacity: 0.72 },
})
