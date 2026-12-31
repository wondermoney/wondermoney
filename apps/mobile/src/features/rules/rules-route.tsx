import { useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, Alert } from 'react-native'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { ApiError } from '@/lib/api/errors'

import type { RuleApplyTarget, RuleDto } from './rules-contract'
import { RuleApplySheet } from './rule-apply-offer'
import { RuleEditorSheet } from './rule-editor-sheet'
import { RulePresetOffer } from './rule-preset-offer'
import { RulesScreen, type RulesViewState } from './rules-screen'
import { mapRules, moveRule, type RuleListItem } from './rules-view-model'
import { useRuleLookups } from './use-rule-lookups'
import { useDeleteRule, useReorderRules, useRules, useUpdateRule } from './use-rules'

type Applying = Readonly<{ target: RuleApplyTarget; ruleName?: string; offer: boolean }>

export function RulesRoute() {
  const query = useRules()
  const lookups = useRuleLookups()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const update = useUpdateRule()
  const reorder = useReorderRules()
  const remove = useDeleteRule()
  const router = useRouter()
  const { t } = useTranslation()
  /** The rule in the editor, `null` for a new one. */
  const [editing, setEditing] = useState<{ rule: RuleDto | null } | null>(null)
  const [applying, setApplying] = useState<Applying | null>(null)

  let state: RulesViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) state = { status: query.isRefreshFailure ? 'refresh-error' : 'loaded', rules: mapRules(query.data, t, lookups), refreshing: query.isRefreshing }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const reportWriteFailure = (title: string, message?: string) => (error: unknown) => {
    if (error instanceof ApiError && error.code === 'demo-forbidden') Alert.alert(t('rules.demoWriteBlocked'))
    else if (error instanceof ApiError && error.code === 'household-read-only') Alert.alert(title, t('common.householdReadOnly'))
    else if (error instanceof ApiError && error.serverCode === 'rule_order_stale') Alert.alert(title, t('rules.orderStale'))
    else Alert.alert(title, message)
  }

  const onMove = (rule: RuleListItem, direction: 'up' | 'down') => {
    if (!('rules' in state)) return
    const order = moveRule(state.rules.map(({ id }) => id), rule.id, direction)
    if (!order) return
    reorder.mutate(order, {
      onError: reportWriteFailure(t('rules.reorderFailed')),
      onSuccess: () => AccessibilityInfo.announceForAccessibility(t('rules.moved', { name: rule.name, position: order.indexOf(rule.id) + 1, total: order.length })),
    })
  }

  return (
    <>
      <RulesScreen
        offer={<RulePresetOffer onInstalled={() => setApplying({ target: 'all', offer: true })} />}
        onApplyAll={() => setApplying({ target: 'all', offer: false })}
        onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/more') }}
        onCreate={() => setEditing({ rule: null })}
        onDelete={(ruleId) => remove.mutate(ruleId, { onError: reportWriteFailure(t('rules.deleteFailedTitle'), t('rules.deleteFailedMessage')) })}
        onMove={onMove}
        onOpenRule={({ id }) => {
          const rule = query.data?.rules.find((candidate) => candidate.ruleKey === id)
          if (rule) setEditing({ rule })
        }}
        onRetry={async () => { await Promise.all([query.refetch(), refetchAccess()]) }}
        onToggleActive={(ruleId, active) => update.mutate({ ruleId, changes: { active } }, { onError: reportWriteFailure(t('rules.toggleFailedTitle'), t('rules.toggleFailedMessage')) })}
        pending={update.isPending || remove.isPending || reorder.isPending}
        readOnly={access !== 'allowed'}
        state={state}
      />
      <RuleEditorSheet
        onClose={() => setEditing(null)}
        onSaved={(rule) => {
          setEditing(null)
          if (rule.active) setApplying({ target: rule.ruleKey, ruleName: rule.name, offer: true })
        }}
        rule={editing?.rule ?? null}
        seed={null}
        visible={editing !== null}
      />
      {applying ? <RuleApplySheet key={applying.target} {...applying} onClose={() => setApplying(null)} /> : null}
    </>
  )
}
