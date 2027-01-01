import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  answerDates,
  answerRows,
  reportsOverview,
  reviewHistory,
  reviewMonth,
  reviewMondays,
  type WeekAction,
  type WeekEntry,
  type WeekOverview,
} from '@wondermoney/shared/first-answer'
import { Redirect, useIsFocused } from 'expo-router'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, Pressable, StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { useUserPreferences } from '@/features/preferences/use-user-preferences'
import { WeeklyReminder } from '@/features/notifications/weekly-reminder'
import { useProfile } from '@/features/self/use-self-resource'
import { ApiError, keepsLastRead } from '@/lib/api/errors'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { DROP_WHEN_REFUSED } from '@/lib/query/query-client'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { weeklyAction, weeklyDetail, weeklyReviews } from './weekly-review-contract'

type Props = { children?: ReactNode; reports?: boolean; homeBlocked?: boolean; linkedRef?: string }

export function WeeklyReviewHistory() {
  const { data } = useUserPreferences()
  return data?.previewFeatures ? <WeeklySummary reports /> : null
}

export function WeeklySummary(props: Props) {
  const query = useProfile()
  const profile = query.data?.profile
  if (props.linkedRef && query.isLoading) return null
  if (!profile?.reviewScope || profile.demo) return props.linkedRef ? <Redirect href="/" /> : props.children
  return <ScopedReview key={profile.reviewScope} scope={profile.reviewScope} {...props} />
}

function ScopedReview({ scope, children, reports, homeBlocked, linkedRef }: Props & { scope: string }) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Weekly review requires an authenticated runtime')
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { hidden } = usePrivacyMode()
  const focused = useIsFocused()
  const palette = usePalette()
  const client = useQueryClient()
  const root = ['reports', runtime.epochId, 'weekly-reviews', scope] as const
  const key = linkedRef ? ([...root, 'notification', linkedRef] as const) : ([...root, 'list'] as const)
  const [showHistory, setShowHistory] = useState(false)
  const [selected, select] = useState<string | undefined>(linkedRef)
  const [expanded, expand] = useState(false)
  const weeks = useInfiniteQuery({
    queryKey: key,
    initialPageParam: '',
    queryFn: ({ pageParam }) => runtime.apiClient.read(weeklyReviews(pageParam)),
    meta: DROP_WHEN_REFUSED,
    getNextPageParam: page => page.before,
    enabled: focused,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: reports || !focused ? false : 30000,
  })
  const page = weeks.data?.pages[0]
  const overview = page && (reports || linkedRef) ? reportsOverview(page) : page
  const current = overview?.current
  const [wasRead, setWasRead] = useState(false)
  if (overview && !wasRead) setWasRead(true)
  const history = reviewHistory(weeks.data?.pages ?? [])
  const match = selected === current?.ref ? current : history.find(w => w.ref === selected)
  const active = linkedRef && (current?.ref !== linkedRef || (selected === linkedRef && current.status === 'skipped')) ? undefined : match
  const detail = useQuery({
    queryKey: [...root, 'detail', selected, active?.revision],
    queryFn: () => runtime.apiClient.read(weeklyDetail(selected ?? '')),
    meta: DROP_WHEN_REFUSED,
    enabled: focused && !!active && !hidden,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const decision = useMutation({
    mutationFn: ({ entry, action }: { entry: WeekEntry; action: WeekAction }) =>
      runtime.apiClient.write(weeklyAction(entry.ref), {
        body: { action, revision: entry.revision },
        commit: (next: WeekOverview) => {
          client.setQueryData(key, { pages: [next], pageParams: [''] })
          if (linkedRef) void client.invalidateQueries({ queryKey: [...root, 'list'] })
          if (!reports && !linkedRef && action === 'skip')
            captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'weekly_spending_summary', action: 'dismissed' })
          select(undefined)
        },
      }),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: root })
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: root })
    },
    retry: false,
    networkMode: 'always',
  })
  const busy = decision.isPending
  useTrackNudgeShown('weekly_spending_summary', focused && !reports && !linkedRef && !homeBlocked && !active && current?.status === 'ready')
  useEffect(() => {
    if (!active || !focused) return
    const handle = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy) select(undefined)
      return true
    })
    return () => handle.remove()
  }, [active, focused, busy])
  function open(entry: WeekEntry) {
    decision.reset()
    select(entry.ref)
    expand(false)
    if (!reports && !linkedRef && entry.status === 'ready')
      captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'weekly_spending_summary', action: 'clicked' })
  }
  const retry = (
    <View>
      <Text accessibilityRole="alert" tone="destructive" variant="meta">
        {t('weeklySummary.error')}
      </Text>
      <Button
        variant="link"
        label={t('firstAnswer.retry')}
        disabled={busy}
        onPress={() => {
          decision.reset()
          void client.invalidateQueries({ queryKey: root })
        }}
      />
    </View>
  )
  // A background refresh can revoke access while a cached detail is open.
  if (linkedRef && ((overview && current?.ref !== linkedRef) || (weeks.isError && !(overview && keepsLastRead(weeks.error))))) return <Redirect href="/" />
  if (weeks.isError) {
    const status = weeks.error instanceof ApiError && weeks.error.status
    // A 404 on the first read is an older server. Once the weeks were read, it is a refusal like the others.
    if (status === 404 && !wasRead) return children
    if (status === 401 || status === 403 || status === 404) return null
    // Without data though it was read before: refused since, and not read again.
    if (!weeks.data) return wasRead ? null : retry
  }
  if (!overview) return null
  if (!reports && !linkedRef && !overview.started) return children
  if (!reports && !linkedRef && homeBlocked) return null
  if (!current && (!reports || !history.length)) return null
  // The numbers stay when only the refresh failed, with the message once beneath them.
  const refreshFailed = !!active && !hidden && detail.isError
  const unread = refreshFailed && !(detail.data && keepsLastRead(detail.error))
  const reviewed = detail.data?.entry
  const summary = detail.data?.summary
  const comparison = detail.data?.comparison
  const historical = active?.status !== 'ready'
  const mondays = reviewMondays(overview, locale)
  const period = active ?? current
  const heading = active
    ? 'numbers'
    : !current
      ? 'history'
      : current.status === 'finished'
        ? 'done'
        : current.status === 'skipped'
          ? 'gap'
          : 'invitation'
  const dates = (entry: WeekEntry) => answerDates(locale, entry.from, entry.to)
  return (
    <Card style={styles.stack}>
      <View style={styles.row}>
        <View style={styles.inline}>
          <Icon name="calendar" color={palette.primary} />
          <Text variant="metaStrong">{t('weeklySummary.title')}</Text>
        </View>
        <Text accessibilityLiveRegion="polite" tone="muted" variant="meta">
          {reviewMonth(locale, overview.month)} · {t('weeklySummary.completed', { count: overview.completed })}
        </Text>
      </View>
      {!active && mondays.length > 0 && (
        <View style={styles.actions}>
          {mondays.map(item => (
            <View
              key={item.ref}
              style={[
                styles.monday,
                { backgroundColor: palette.accent, borderColor: item.status === 'ready' ? palette.primary : palette.accent },
              ]}
            >
              <Text variant="metaStrong">{item.label}</Text>
              <View style={styles.inline}>
                {item.status === 'ready' ? (
                  <View style={[styles.circle, { borderColor: palette.primary }]} />
                ) : (
                  <Text tone="muted" variant="metaStrong">
                    {item.status === 'finished' ? '✓' : '–'}
                  </Text>
                )}
                <Text tone="muted" variant="meta">
                  {t('weeklySummary.' + item.status)}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}
      <View>
        <Text accessibilityLiveRegion="polite" variant="subheading">
          {t('weeklySummary.' + heading)}
        </Text>
        {period && (
          <Text tone="muted" variant="meta">
            {dates(period)}
          </Text>
        )}
      </View>
      {active ? (
        <>
          {hidden ? (
            <Text>{t('weeklySummary.hidden')}</Text>
          ) : unread ? (
            retry
          ) : detail.isPending ? (
            <Text>…</Text>
          ) : !summary ? (
            <Text>{t('weeklySummary.removed')}</Text>
          ) : (
            <>
              <Text variant="meta" tone="muted">
                {summary.account ?? t('firstAnswer.accounts')} · {t('firstAnswer.payments', { count: summary.count })}
              </Text>
              <View style={styles.row}>
                <Text variant="metaStrong">{t('firstAnswer.total')}</Text>
                <Amount value={summary.total} currency={summary.currency} locale={locale} size="amount" />
              </View>
              {comparison && (
                <View style={styles.row}>
                  {comparison.difference !== 0 && (
                    <Amount value={Math.abs(comparison.difference)} currency={summary.currency} locale={locale} size="amount" />
                  )}
                  <Text variant="meta" tone="muted">
                    {t(
                      comparison.difference === 0
                        ? 'weeklySummary.same'
                        : comparison.difference > 0
                          ? 'weeklySummary.more'
                          : 'weeklySummary.less',
                    )}{' '}
                    {answerDates(locale, comparison.from, comparison.to)}
                  </Text>
                </View>
              )}
              {answerRows(summary, expanded).map(row => (
                <View style={styles.bar} key={row.key}>
                  <View style={styles.row}>
                    <Text variant="metaStrong">
                      {row.key === '-1' ? t('transactions.uncategorized') : translateCategoryName(row.name, t, row.system)}
                    </Text>
                    <Amount value={row.amount} currency={summary.currency} locale={locale} size="amount" />
                  </View>
                  <View style={[styles.track, { backgroundColor: palette.muted }]}>
                    <View style={[styles.track, { width: (row.percent + '%') as `${number}%`, backgroundColor: palette.primary }]} />
                  </View>
                </View>
              ))}
              {summary.categories.length > 3 && (
                <Button variant="link" label={t(expanded ? 'firstAnswer.less' : 'firstAnswer.more')} onPress={() => expand(!expanded)} />
              )}
              {historical && (
                <Text tone="muted" variant="meta">
                  {t('weeklySummary.changes')}
                </Text>
              )}
            </>
          )}
          <View style={styles.actions}>
            {summary &&
              !hidden &&
              !unread &&
              current?.ref === active.ref &&
              current.status === 'ready' &&
              reviewed?.status === 'ready' && (
                <Button
                  disabled={busy || detail.isFetching || detail.isError || weeks.isError}
                  label={t('weeklySummary.finish')}
                  onPress={() => decision.mutate({ entry: reviewed, action: 'finish' })}
                />
              )}
            <Button
              variant="ghost"
              disabled={busy}
              label={t(historical ? 'weeklySummary.close' : 'weeklySummary.back')}
              onPress={() => select(undefined)}
            />
          </View>
        </>
      ) : (
        <>
          {current && (
            <>
              {current.status !== 'ready' && (
                <Text tone="muted" variant="meta">
                  {t(current.status === 'finished' ? 'weeklySummary.next' : 'weeklySummary.counts')}
                </Text>
              )}
              <View style={styles.actions}>
                {current.status === 'skipped' ? (
                  <Button
                    disabled={busy || weeks.isError}
                    label={t('weeklySummary.reopen')}
                    onPress={() => decision.mutate({ entry: current, action: 'reopen' })}
                  />
                ) : (
                  <Button
                    disabled={busy}
                    variant={current.status === 'ready' ? 'primary' : 'outline'}
                    label={t(current.status === 'ready' ? 'weeklySummary.review' : 'weeklySummary.view')}
                    onPress={() => open(current)}
                  />
                )}
                {current.status === 'ready' && (
                  <Button
                    variant="ghost"
                    disabled={busy || weeks.isError}
                    label={t('weeklySummary.skip')}
                    onPress={() => decision.mutate({ entry: current, action: 'skip' })}
                  />
                )}
              </View>
            </>
          )}
          {current?.status === 'finished' && !reports && <WeeklyReminder />}
          {!reports && !linkedRef && history.length > 0 && (
            <Button label={t('weeklySummary.history')} variant="link" onPress={() => setShowHistory(!showHistory)} />
          )}
          {(showHistory || reports) && history.length > 0 && (
            <View>
              {reports && current && <Text variant="metaStrong">{t('weeklySummary.history')}</Text>}
              {history.map(entry => (
                <Pressable
                  key={entry.ref}
                  disabled={busy}
                  accessibilityRole="button"
                  onPress={() => open(entry)}
                  style={[styles.row, styles.item, { borderBottomColor: palette.border }]}
                >
                  <Text variant="meta">{dates(entry)}</Text>
                  <Text variant="metaStrong">{t('weeklySummary.' + entry.status)}</Text>
                  <Icon name="chevron-right" color={palette.mutedForeground} />
                </Pressable>
              ))}
              {weeks.hasNextPage && (
                <Button
                  variant="link"
                  disabled={weeks.isFetching}
                  label={t('weeklySummary.older')}
                  onPress={() => void weeks.fetchNextPage()}
                />
              )}
            </View>
          )}
        </>
      )}
      {(weeks.isError || decision.isError || refreshFailed) && !unread && retry}
    </Card>
  )
}
const { spacing } = themeTokens
const styles = StyleSheet.create({
  stack: { gap: spacing[3] },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], flexWrap: 'wrap' },
  monday: {
    flexGrow: 1,
    flexBasis: themeTokens.touchTarget.minimum * 2,
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
    borderRadius: themeTokens.radius.md,
    borderWidth: 1,
    gap: spacing[1],
  },
  circle: { height: spacing[3], width: spacing[3], borderRadius: spacing[2], borderWidth: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  track: { height: spacing[1], borderRadius: spacing[1] },
  bar: { gap: spacing[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  item: { minHeight: themeTokens.touchTarget.minimum, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing[2] },
})
