import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isDevice } from 'expo-device'
import { type Href, useIsFocused, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppState, Linking, StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useProfile } from '@/features/self/use-self-resource'
import { expoPushDevice, hasPushProject } from '@/lib/push/push-device'
import { securePushTokenStore } from '@/lib/push/push-token-store'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

import { changeReminder, getReminder, pushPreferencesEndpoint, type ReminderState } from './push-contract'
import { enableWeeklyReminder } from './push-registration'
import { pushPreferencesKey } from './query-keys'

export function WeeklyReminder({ settings = false }: { settings?: boolean }) {
  const supported = useConfirmedFeature(features => features.push)
  const profile = useProfile().data?.profile
  if (!supported || !profile?.reviewScope || profile.demo || !isDevice || !expoPushDevice.platform || !hasPushProject()) return null
  return <PhoneReminder key={profile.reviewScope} scope={profile.reviewScope} settings={settings} />
}

type Action = 'enable' | 'disable' | 'dismiss' | 'claim'
type Feedback = 'denied' | 'unavailable' | 'saved' | 'error'

function PhoneReminder({ scope, settings }: { scope: string; settings: boolean }) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Reminders require a signed-in session')
  const api = runtime.apiClient
  const focused = useIsFocused()
  const client = useQueryClient()
  const key = ['reports', runtime.epochId, 'weekly-reviews', scope, 'reminder'] as const
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.read(getReminder),
    enabled: focused,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: focused ? 30000 : false,
  })
  const [present, setPresent] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>()
  const claimed = useRef(false)
  const { mutate, isPending } = useMutation({
    mutationFn: async (action: Action) => {
      if (action === 'enable') return enableWeeklyReminder({ api, device: expoPushDevice, store: securePushTokenStore })
      const state = await api.write(changeReminder, { body: { action }, commit: () => undefined })
      return { status: 'updated' as const, state }
    },
    networkMode: 'always',
    retry: false,
    onSuccess: (result, action) => {
      if (result.status === 'denied' || result.status === 'unavailable') {
        setFeedback(result.status)
        return
      }
      const { state } = result
      client.setQueryData(key, state)
      if (action === 'claim') {
        if (state.claimed) {
          setPresent(true)
          captureAnalyticsEvent('push_offer_shown', { category: 'weeklyReview' })
        }
        return
      }
      if (action === 'dismiss') {
        setPresent(false)
        return
      }
      void client.invalidateQueries({ queryKey: pushPreferencesKey(runtime.epochId) })
      if (action === 'disable') {
        void api
          .read(pushPreferencesEndpoint)
          .then(prefs => {
            if (!Object.values(prefs).some(Boolean)) return expoPushDevice.stopTokenUpdates()
          })
          .catch(() => undefined)
      }
      setFeedback('saved')
      captureAnalyticsEvent('push_category_toggled', { category: 'weeklyReview', enabled: state.enabled })
    },
    onError: (_, action) => {
      if (action !== 'claim') setFeedback('error')
      void client.invalidateQueries({ queryKey: key })
    },
  })
  useEffect(() => {
    if (settings || !focused || !query.data?.offer || claimed.current) return
    claimed.current = true
    mutate('claim')
  }, [settings, focused, query.data?.offer, mutate])
  useEffect(() => {
    if (feedback !== 'denied') return
    // A grant in system settings allows a retry. The person still chooses whether to enroll.
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setFeedback(undefined)
    })
    return () => subscription.remove()
  }, [feedback])
  if (!query.data?.available || (!settings && !present)) return null
  return (
    <ReminderPanel
      state={query.data}
      busy={isPending}
      settings={settings}
      feedback={feedback}
      act={action => {
        setFeedback(undefined)
        mutate(action)
      }}
    />
  )
}

export function ReminderPanel({
  state,
  busy,
  settings,
  feedback,
  act,
}: {
  state: ReminderState
  busy: boolean
  settings: boolean
  feedback?: Feedback
  act: (action: Exclude<Action, 'claim'>) => void
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const denied = feedback === 'denied'
  return (
    <View style={[styles.stack, settings && styles.inSettings]}>
      <Text variant="metaStrong">{t('weeklyReminder.title')}</Text>
      <Text tone="muted" variant="meta">
        {t('weeklyReminder.when')}
      </Text>
      <Text tone="muted" variant="meta">
        {t(state.weeklyEmail ? 'weeklyReminder.emailOn' : 'weeklyReminder.emailOff')}
      </Text>
      {state.enabled && (
        <Text accessibilityLiveRegion="polite" variant="metaStrong">
          {t(state.thisPhone ? 'weeklyReminder.on' : 'weeklyReminder.other')}
        </Text>
      )}
      {feedback && feedback !== 'saved' && (
        <Text accessibilityRole="alert" variant="meta">
          {t(`weeklyReminder.${feedback}`)}
        </Text>
      )}
      <View style={styles.actions}>
        {denied ? (
          <Button variant="outline" label={t('weeklyReminder.permission')} onPress={() => void Linking.openSettings()} />
        ) : !state.enabled ? (
          <Button disabled={busy} label={t('weeklyReminder.enable')} onPress={() => act('enable')} />
        ) : (
          settings && <Button disabled={busy} variant="outline" label={t('weeklyReminder.disable')} onPress={() => act('disable')} />
        )}
        {!settings && !state.enabled && (
          <Button disabled={busy} variant="ghost" label={t('weeklyReminder.dismiss')} onPress={() => act('dismiss')} />
        )}
        {state.weeklyEmail && (
          <Button
            disabled={busy}
            variant="link"
            label={t('weeklyReminder.manage')}
            onPress={() => router.push('/settings/notifications' as Href)}
          />
        )}
      </View>
    </View>
  )
}
const styles = StyleSheet.create({
  stack: { gap: themeTokens.spacing[2], paddingVertical: themeTokens.spacing[3] },
  // A settings group runs to the screen edges and leaves the inset to its rows.
  inSettings: { paddingHorizontal: themeTokens.layout.screenPadding },
  actions: { gap: themeTokens.spacing[2], flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center' },
})
