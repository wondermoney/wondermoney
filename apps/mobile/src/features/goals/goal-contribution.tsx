import { useQuery } from '@tanstack/react-query'
import { type Contribution, contributionKey, goalContribution, stillCurrent } from '@wondermoney/shared/goal-contribution'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useHousehold } from '@/features/household/use-household'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { useProfile } from '@/features/self/use-self-resource'
import { useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { usePlanningReview } from '@/lib/telemetry/use-planning-review'
import { themeTokens } from '@/theme/tokens'

import { ReserveEditor } from './goal-detail-screen'
import { availableToAssignEndpoint } from './goals-contract'
import { HeldInBudget } from './held-in-budget'
import { availableToAssignKey } from './query-keys'
import type { useGoalMutations } from './use-goal-mutations'
import type { useGoals } from './use-goals'

type Props = { goals: ReturnType<typeof useGoals>; mutation: ReturnType<typeof useGoalMutations> }

export function GoalContribution(props: Props) {
  const { hidden } = usePrivacyMode()
  const profile = useProfile()
  const household = useHousehold()
  const scope = contributionKey(profile.data?.profile, household.data)
  if (hidden || !scope || profile.isError || household.isError) return null
  return <Review key={scope} {...props} scope={scope} profile={profile} household={household} />
}

function Review({ scope, goals, mutation, profile, household }: Props & {
  scope: string
  profile: ReturnType<typeof useProfile>
  household: ReturnType<typeof useHousehold>
}) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Review requires an authenticated runtime')
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const { loaded, dismissed, dismiss } = useTimedDismissal(scope, 32 * 86400000)
  const [editor, setEditor] = useState<{ offer: Contribution; assigned: () => void } | null>(null)
  const preview = editor?.offer
  const [stale, setStale] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const checking = useRef(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const accounts = useAccounts()
  const capacity = useQuery({
    queryKey: availableToAssignKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(availableToAssignEndpoint),
    enabled: loaded && !dismissed,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  })
  // Pull-to-refresh and assignments from detail also refresh the available pool.
  const refreshCapacity = capacity.refetch
  useEffect(() => {
    if (loaded && !dismissed && !preview && capacity.dataUpdatedAt && goals.dataUpdatedAt > capacity.dataUpdatedAt && !capacity.isError) {
      void refreshCapacity()
    }
  }, [loaded, dismissed, preview, goals.dataUpdatedAt, capacity.dataUpdatedAt, capacity.isError, refreshCapacity])

  const offer = goalContribution(goals.data?.goals ?? [], capacity.data, accounts.data?.currencyCode)
  const waiting = !preview && (!capacity.isFetchedAfterMount || [profile, household, accounts, goals, capacity].some(q => q.isFetching))
  const visible = loaded && !dismissed && !accounts.isError && !capacity.isError && !waiting
  const { review, onLayout } = usePlanningReview('goal_contribution', visible && !!offer && !announcement, !!preview)
  const owner = household.data?.members.find(member => member.role === 'owner')?.appuserKey
  useLayoutEffect(() => review.cancel, [
    review, runtime.epochId, owner, household.data?.viewerAppuserKey, offer?.goalKey, offer?.currencyCode, locale,
  ])
  const close = () => { review.cancel(); setEditor(null) }
  const [noteDirty, setNoteDirty] = useState(false)
  const closeEditor = useDiscardOnClose({ dirty: noteDirty, busy: !!preview && mutation.isGoalPending(preview.goalKey), onClose: close })
  if (announcement) return <Text accessibilityLiveRegion="polite" tone="success" variant="meta">{announcement}</Text>
  if (!visible || !offer) return null

  const assign = async (before: Contribution, amount: number, note?: string) => {
    checking.current = true
    try {
      const [list, balance, person] = await Promise.all([goals.refetch(), capacity.refetch(), profile.refetch()])
      if (!active.current || !list.isSuccess || !balance.isSuccess || !person.isSuccess ||
          scope !== contributionKey(person.data.profile, household.data) ||
          !stillCurrent(before, goalContribution(list.data.goals, balance.data, accounts.data?.currencyCode))) {
        close()
        setStale(true)
        throw new Error('Contribution changed')
      }
      await mutation.mutateAsync({ kind: 'assign', goalId: before.goalKey, amount, currency: before.currencyCode, note })
    } finally {
      checking.current = false
    }
  }

  return (
    <View onLayout={onLayout} style={styles.review}>
      {stale ? <Notice title={t('goals.contribution.stale')} /> : null}
      <View style={styles.row}>
        <Text variant="bodyStrong">{offer.name}</Text>
        <Amount value={offer.amount} locale={locale} currency={offer.currencyCode} />
      </View>
      <View style={styles.inputs}>
        {(['monthly', 'remaining', 'available'] as const).map(field => (
          <View key={field} style={styles.row}>
            <Text variant="meta" tone="muted">{t(`goals.contribution.${field}`)}</Text>
            <Amount value={offer[field]} locale={locale} currency={offer.currencyCode} />
          </View>
        ))}
      </View>
      <HeldInBudget held={capacity.data?.heldInBudget} available={offer.available} currency={offer.currencyCode} locale={locale} />
      <Text variant="meta" tone="muted">{t('goals.contribution.why')}</Text>
      <View style={styles.row}>
        <Button label={t('goals.contribution.review')} variant="secondary" onPress={() => { setStale(false); setEditor({ offer, assigned: review.open() }) }} />
        <Button label={t('goals.contribution.dismiss')} variant="ghost" onPress={() => { review.dismiss(); dismiss() }} />
      </View>
      {preview && preview.goalKey === offer.goalKey && preview.currencyCode === offer.currencyCode ? (
        <Sheet visible title={t('goalDetail.assignTitle')} closeLabel={t('common.cancel')} onClose={() => { if (!checking.current) void closeEditor() }}>
          <ReserveEditor
            key={locale}
            action="assign"
            review={preview}
            heldInBudget={capacity.data?.heldInBudget}
            goal={preview}
            locale={locale}
            pending={mutation.isGoalPending(preview.goalKey)}
            disabled={mutation.isGoalWriteBlocked(preview.goalKey)}
            isGoalWriteBlocked={() => checking.current || mutation.isGoalWriteBlocked(preview.goalKey)}
            takesNote={mutation.takesNote}
            onWrite={(amount, note) => assign(preview, amount, note)}
            onCancel={() => void closeEditor()}
            onDirtyChange={setNoteDirty}
            onSuccess={message => { editor?.assigned(); setAnnouncement(message); close(); dismiss() }}
          />
        </Sheet>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  review: { gap: themeTokens.spacing[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: themeTokens.spacing[2] },
  inputs: { flexDirection: 'row', flexWrap: 'wrap', columnGap: themeTokens.spacing[6], rowGap: themeTokens.spacing[2] },
})
