import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'

import type { ProductRuntime } from '@/components/providers/product-runtime-provider'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

import { joinGuideEndpoint } from './household-contract'
import { householdKey } from './query-keys'

const labels = {
  viewer: 'household.members.roleViewer',
  member: 'household.members.roleMember',
  admin: 'household.members.roleAdmin',
} as const

export function HouseholdJoinGuide({ runtime, scope, onDismiss, onFollow }: {
  runtime: ProductRuntime
  scope: string
  onDismiss: () => void
  onFollow: (path: '/accounts' | '/settings/household') => void
}) {
  const { t } = useTranslation()
  const leaving = useRef(false)
  const stopped = useRef(false)
  useEffect(() => {
    stopped.current = false
    return () => { stopped.current = true }
  }, [])
  const dismiss = () => {
    stopped.current = true
    onDismiss()
  }
  const query = useQuery({
    queryKey: [...householdKey(runtime.epochId), 'join-guide', scope],
    queryFn: async () => {
      const current = await runtime.apiClient.read(joinGuideEndpoint)
      return current?.joinScope === scope ? current : null
    },
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })
  const invalid = query.isError || query.data === null
  useEffect(() => {
    if (invalid) onDismiss()
  }, [invalid, onDismiss])

  const guide = query.isFetchedAfterMount && !query.isFetching && !invalid ? query.data : null
  const follow = async () => {
    if (leaving.current || !guide) return
    leaving.current = true
    const fresh = await query.refetch()
    if (stopped.current) return
    if (fresh.isError || !fresh.data || fresh.data.hasAccounts !== guide.hasAccounts || fresh.data.role !== guide.role) {
      leaving.current = false
      return
    }
    captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'household_join' })
    onFollow(guide.hasAccounts ? '/accounts' : '/settings/household')
  }

  return (
    <Sheet visible title={t(guide ? 'household.guide.title' : 'household.guide.checking')} onClose={dismiss}>
      <View style={{ gap: themeTokens.spacing[4] }}>
        {guide ? (
          <>
            <Text variant="body">{t('household.guide.location')}</Text>
            <Text variant="body">{t(labels[guide.role])} · {t(`household.guide.${guide.role}`)}</Text>
            {!guide.hasAccounts ? <Text tone="muted" variant="body">{t('household.guide.empty')}</Text> : null}
            <Button block label={t(guide.hasAccounts ? 'household.guide.accounts' : 'household.guide.members')} onPress={() => void follow()} />
          </>
        ) : null}
        <Button block label={t('household.guide.skip')} onPress={dismiss} variant="ghost" />
      </View>
    </Sheet>
  )
}
