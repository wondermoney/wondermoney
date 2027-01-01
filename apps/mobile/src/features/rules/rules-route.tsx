import { useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, Alert } from 'react-native'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { ApiError } from '@/lib/api/errors'

import type { RuleApplyTarget, RuleDto } from './rules-contract'
import { RuleApplySheet } from './rule-apply-offer'
import { RuleEditorSheet } from './rule-editor-sheet'
import { RulePresetOffer } from './rule-preset-offer'
import { RulesScreen, type RulesViewState } from './rules-screen'
import { mapRules, moveRule, ruleNotFound, ruleToEditorForm, type RuleListItem } from './rules-view-model'
import { useRefetchRuleNames, useRuleLookups } from './use-rule-lookups'
import { useDeleteRule, useReorderRules, useRules, useUpdateRule } from './use-rules'

type Applying = Readonly<{ target: RuleApplyTarget; ruleName?: string; offer: boolean }>

type Editing = Readonly<{ rule: RuleDto | null }>

export function RulesRoute() {
  const query = useRules()
  const lookups = useRuleLookups()
  const refetchNames = useRefetchRuleNames()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const update = useUpdateRule()
  const reorder = useReorderRules()
  const remove = useDeleteRule()
  const router = useRouter()
  const { t, i18n } = useTranslation()
  /** The rule in the editor, `null` for a new one. */
  const [editing, setEditing] = useState<Editing | null>(null)
  /** The open editor as it is now, for a save that ends after its own editor was closed. */
  const openEditor = useRef<Editing | null>(null)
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

  const onToggleActive = (ruleId: number, active: boolean) => update.mutate({ ruleId, changes: { active } }, {
    onError: (error) => {
      const title = t('rules.toggleFailedTitle')
      const rule = query.data?.rules.find((candidate) => candidate.ruleKey === ruleId)
      const form = rule ? ruleToEditorForm(rule, i18n.resolvedLanguage ?? i18n.language) : null
      const missing = ruleNotFound(error, form ?? { actions: [], conditions: [] })
      if (missing) {
        Alert.alert(title, missing.problem === 'notFound'
          ? t('rules.editor.notFound')
          : `${t('rules.missingReference')} ${t(`rules.editor.${missing.problem}`)}`)
      } else if (error instanceof ApiError && error.serverCode === 'not_found') Alert.alert(title, t('rules.gone'))
      else reportWriteFailure(title, t('rules.toggleFailedMessage'))(error)
    },
  })

  const showEditor = (next: Editing | null) => {
    openEditor.current = next
    setEditing(next)
  }

  return (
    <>
      <RulesScreen
        offer={(atLimit) => <RulePresetOffer atLimit={atLimit} onInstalled={() => setApplying({ target: 'all', offer: true })} />}
        onApplyAll={() => setApplying({ target: 'all', offer: false })}
        onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/more') }}
        onCreate={() => showEditor({ rule: null })}
        onDelete={(ruleId) => remove.mutate(ruleId, { onError: reportWriteFailure(t('rules.deleteFailedTitle'), t('rules.deleteFailedMessage')) })}
        onMove={onMove}
        onOpenRule={({ id }) => {
          const rule = query.data?.rules.find((candidate) => candidate.ruleKey === id)
          if (rule) showEditor({ rule })
        }}
        onRetry={async () => { await Promise.all([query.refetch(), refetchNames(), refetchAccess()]) }}
        onToggleActive={onToggleActive}
        pending={update.isPending || remove.isPending || reorder.isPending}
        readOnly={access !== 'allowed'}
        state={state}
      />
      <RuleEditorSheet
        onClose={() => showEditor(null)}
        onSaved={(rule) => {
          // `editing` is the editor that sent the save: another one opened since stays as it is.
          if (openEditor.current !== null && openEditor.current !== editing) return
          showEditor(null)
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
