import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { answerDates, answerRows, matchesAnswer, showsAnswerSteps, type AnswerReport, type AnswerAction, type AnswerCategory, type HomeProgress } from '@wondermoney/shared/first-answer'
import { useIsFocused } from 'expo-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppState, BackHandler, Pressable, StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FormRowNote, FormSwitchRow } from '@/components/ui/form-row'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { useProfile } from '@/features/self/use-self-resource'
import { ApiError, keepsLastRead } from '@/lib/api/errors'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { DROP_WHEN_REFUSED } from '@/lib/query/query-client'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { progressActionEndpoint, progressEndpoint } from './first-answer-contract'

type Props = {
  report?: AnswerReport
  onNavigate?: (href: string) => void
  /** Told while the card with its steps stands on Home, so nothing beside it asks for the same. */
  onShown?: (shown: boolean) => void
  settings?: boolean
}

export function FirstAnswer(props: Props) {
  const profile = useProfile()
  const scope = profile.data?.profile.reviewScope
  if (!scope || profile.data?.profile.demo) return null
  return <ScopedAnswer {...props} key={scope} scope={scope} />
}

function ScopedAnswer({ scope, onNavigate, onShown, settings, report }: Props & { scope: string }) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Home progress requires an authenticated runtime')
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const palette = usePalette()
  const { hidden } = usePrivacyMode()
  const focused = useIsFocused()
  const client = useQueryClient()
  const homeKey = ['home-progress', runtime.epochId, scope] as const
  const key = report ? [...homeKey, 'report', report.month] : homeKey
  const [reveal, setReveal] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [category, setCategory] = useState<string>()
  const query = useQuery({
    queryKey: key,
    queryFn: () => runtime.apiClient.read(progressEndpoint(undefined, report?.month)),
    meta: DROP_WHEN_REFUSED,
    enabled: focused, gcTime: 0, retry: false, refetchOnWindowFocus: 'always', refetchOnReconnect: true,
    refetchInterval: q => settings || report || !focused || ['disabled', 'closed'].includes(q.state.data?.state ?? '') ? false : 30000,
  })
  const result = query.data
  const state = result?.state
  const summary = result?.summary
  const shown = state === 'answered' || (state === 'ready' && reveal)
  const detail = useQuery({
    queryKey: [...key, result?.revision, category],
    enabled: focused && shown && !!category && !hidden,
    gcTime: 0, retry: false,
    queryFn: () => runtime.apiClient.read(progressEndpoint(category)),
  })
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    onMutate: async () => { await client.cancelQueries({ queryKey: homeKey }) },
    mutationFn: (action: AnswerAction) => runtime.apiClient.write(progressActionEndpoint, {
      body: { action, revision: result?.revision, ...(report && { month: report.month }) },
      commit: (next: HomeProgress) => {
        client.setQueryData(key, next)
        void client.invalidateQueries({ queryKey: ['reports', runtime.epochId, 'weekly-reviews', scope] })
        if (report) client.setQueryData(homeKey, next)
        if (action === 'seen' || action === 'snooze') captureAnalyticsEvent('in_app_nudge_interacted', {
          nudge: 'first_answer', action: action === 'seen' ? 'completed' : 'dismissed',
        })
      },
    }),
    onError: () => { void query.refetch() },
  })
  const action = mutation.mutate
  const busy = mutation.isPending
  const failed = mutation.isError
  useTrackNudgeShown('first_answer', !report && !settings && focused && state === 'ready' && !hidden && !reveal)
  const visibleAnswer = focused && !settings && !hidden && !query.isError && state === 'ready' && !!summary && (report ? matchesAnswer(report, summary) : reveal)
  useEffect(() => {
    if (!visibleAnswer || busy || failed) return
    const frame = requestAnimationFrame(() => { if (AppState.currentState === 'active') action('seen') })
    return () => cancelAnimationFrame(frame)
  }, [visibleAnswer, busy, failed, action, query.dataUpdatedAt])
  useEffect(() => {
    if (!category || !focused || !shown) return
    const handle = BackHandler.addEventListener('hardwareBackPress', () => { setCategory(undefined); return true })
    return () => handle.remove()
  }, [category, focused, shown])

  // What was read stays when only the refresh failed, with the message beneath it.
  const unread = query.isError && !(result && keepsLastRead(query.error))
  const stepsShown = !report && !settings && !unread && showsAnswerSteps(state)
  useEffect(() => {
    if (!stepsShown) return
    onShown?.(true)
    return () => onShown?.(false)
  }, [stepsShown, onShown])
  if (report) return null
  if (query.error instanceof ApiError && query.error.status === 404) return null
  const retry = (
    <View style={settings && styles.inSettings}>
      <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('firstAnswer.error')}</Text>
      <Button variant="link" label={t('firstAnswer.retry')} disabled={busy} onPress={() => {
        if (failed && !query.isError) action(mutation.variables)
        else { mutation.reset(); void query.refetch() }
      }} />
    </View>
  )
  if (unread) return retry
  const retryNeeded = failed || query.isError
  if (!result || (!settings && state === 'closed')) return null
  if (settings) return (
    <View>
      <FormSwitchRow label={t('firstAnswer.toggle')} disabled={busy} value={state !== 'disabled'} onValueChange={v => action(v ? 'enable' : 'disable')} />
      <FormRowNote>
        {(state !== 'answered' && state !== 'closed' && state !== 'disabled' ? `${t('firstAnswer.startReview')} ` : '') + t('firstAnswer.reviewTiming')}
      </FormRowNote>
      {retryNeeded && retry}
    </View>
  )
  if (state === 'disabled') return null
  if (state === 'paused') return (
    <View>
      <Button label={t('firstAnswer.resume')} variant="link" disabled={busy} onPress={() => action('resume')} />
      {retryNeeded && retry}
    </View>
  )
  const name = (row: AnswerCategory) => row.key === '-1' ? t('transactions.uncategorized') : translateCategoryName(row.name, t, row.system)
  const selected = summary?.categories.find(row => row.key === category)
  const steps = state === 'answered' ? 3 : summary ? 2 : 1
  const payments = detail.data?.revision === result.revision ? detail.data.summary?.payments : undefined
  return (
    <Card style={styles.stack}>
      <View style={styles.row}>
        <Icon name={state === 'answered' ? 'check' : 'pie-chart'} color={palette.primary} />
        <Text style={styles.flex} variant="metaStrong">{t('firstAnswer.title')}</Text>
        <Text accessibilityLiveRegion="polite" tone="muted" variant="meta">{steps}/3</Text>
      </View>
      <View style={styles.row}>
        {[1, 2, 3].map(step => <View key={step} style={[styles.track, styles.flex, { backgroundColor: step <= steps ? palette.primary : palette.muted }]} />)}
      </View>
      <View style={styles.label}>
        <Text accessibilityLiveRegion="polite" variant="subheading">
          {shown && !hidden && selected ? name(selected) : state === 'answered' ? t('firstAnswer.complete') : t('firstAnswer.question')}
        </Text>
        <Text tone="muted" variant="meta">
          {summary ? hidden ? t('firstAnswer.show') : [
            summary.account ?? t('firstAnswer.accounts'), answerDates(locale, summary.from, summary.to),
            t('firstAnswer.payments', { count: selected?.count ?? summary.count }),
          ].join(' · ') : state === 'updating' ? t('firstAnswer.updating') : state === 'incomplete' ? t('firstAnswer.incomplete') : t('firstAnswer.waiting')}
        </Text>
      </View>
      {shown && summary && !hidden ? (
        <View style={styles.stack}>
          {selected ? (
            <>
              {detail.isError || (detail.isSuccess && !payments) ? (
                <Button label={t('firstAnswer.retry')} variant="link" onPress={() => { void detail.refetch(); void query.refetch() }} />
              ) : null}
              {payments?.map((payment, index) => (
                <View style={styles.row} key={index}>
                  <View style={styles.flex}>
                    <Text variant="metaStrong">{payment.name || t('firstAnswer.payment')}</Text>
                    <Text tone="muted" variant="meta">{answerDates(locale, payment.date, payment.date)}</Text>
                  </View>
                  <Amount value={payment.amount} currency={summary.currency} locale={locale} size="amount" />
                </View>
              ))}
            </>
          ) : (
            <>
              {answerRows(summary, expanded).map(row => (
                <Pressable key={row.key} accessibilityHint={t('firstAnswer.details')} accessibilityRole="button"
                  onPress={() => setCategory(row.key)} style={({ pressed }) => [styles.category, pressed && { backgroundColor: palette.muted }]}>
                  <View style={styles.row}>
                    <Text style={styles.flex} variant="metaStrong">{name(row)}</Text>
                    <Amount value={row.amount} currency={summary.currency} locale={locale} size="amount" />
                    <Icon name="chevron-right" color={palette.mutedForeground} />
                  </View>
                  <View style={[styles.track, { backgroundColor: palette.muted }]}>
                    <View style={[styles.track, { width: `${row.percent}%`, backgroundColor: palette.primary }]} />
                  </View>
                </Pressable>
              ))}
              {summary.categories.length > 3 && (
                <Button label={t(expanded ? 'firstAnswer.less' : 'firstAnswer.more')} variant="link" onPress={() => setExpanded(!expanded)} />
              )}
            </>
          )}
          <View style={[styles.row, styles.total, { borderTopColor: palette.border }]}>
            <Text style={styles.flex} variant="metaStrong">{t('firstAnswer.total')}</Text>
            <Amount value={selected?.amount ?? summary.total} currency={summary.currency} locale={locale} size="amount" />
          </View>
        </View>
      ) : null}
      {retryNeeded && retry}
      <View style={styles.actions}>
        {state === 'waiting' && <Button variant="link" label={t('firstAnswer.history')} onPress={() => onNavigate?.('/reports/spending-by-category')} />}
        {selected?.key === '-1' && !hidden && <Button variant="link" label={t('firstAnswer.add')} onPress={() => onNavigate?.('/accounts/transactions')} />}
        {selected && <Button variant="outline" label={t('firstAnswer.back')} onPress={() => setCategory(undefined)} />}
        {shown ? <Button label={t('firstAnswer.done')} disabled={busy || state !== 'answered'} onPress={() => action('close')} />
          : state === 'ready' ? !hidden && (
            <Button label={t('firstAnswer.see')} disabled={busy} onPress={() => {
              setReveal(true)
              captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'first_answer' })
            }} />
          ) : state === 'waiting' ? <Button variant="secondary" label={t('firstAnswer.add')} onPress={() => onNavigate?.('/accounts/transactions')} />
            : <Button variant="outline" label={t('firstAnswer.retry')} disabled={query.isFetching} onPress={() => void query.refetch()} />}
        {!shown && (state === 'ready' || state === 'waiting') && <Button label={t('firstAnswer.later')} disabled={busy} variant="ghost" onPress={() => action('snooze')} />}
      </View>
    </Card>
  )
}

const { spacing } = themeTokens
const styles = StyleSheet.create({
  stack: { gap: spacing[3] },
  flex: { flex: 1, minWidth: 0 },
  label: { gap: spacing[1] },
  // A settings group runs to the screen edges and leaves the inset to its rows.
  inSettings: { paddingHorizontal: themeTokens.layout.fieldInset, paddingBottom: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  track: { height: spacing[1], borderRadius: spacing[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  category: { gap: spacing[2], minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center' },
  total: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing[3] },
})
