import type { TFunction } from 'i18next'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'

import type { RuleApplyTarget, RuleDto } from './rules-contract'
import { useRuleApply, useRuleApplyCount, type RuleApplyFailure, type RuleApplyState } from './use-rules'

const FAILURES: Readonly<Record<RuleApplyFailure, string>> = {
  'in-progress': 'rules.apply.inProgress',
  demo: 'rules.apply.demo',
  'read-only': 'rules.apply.read-only',
  access: 'rules.apply.access',
  failed: 'rules.apply.failed',
  general: 'rules.apply.error',
}

function applyMessage(state: Exclude<RuleApplyState, { phase: 'idle' }>, locale: string, t: TFunction): string {
  switch (state.phase) {
    case 'running': {
      if (!state.progress) return t('rules.apply.queued')
      return t('rules.apply.progress', { processed: formatNumber(state.progress.processed, locale), total: formatNumber(state.progress.total, locale) })
    }
    case 'background':
      return t('rules.apply.continues')
    case 'done':
      return t('rules.apply.done', { count: state.changed })
    default:
      return t(FAILURES[state.reason])
  }
}

/** After a rule is saved: offer to apply it to the transactions already there. */
export function RuleApplyOffer({ rule, onClose }: { rule: RuleDto; onClose: () => void }) {
  return <RuleApplySheet offer onClose={onClose} ruleName={rule.name} target={rule.ruleKey} />
}

/**
 * Apply one rule, or every active rule, to the transactions already there, as web's
 * `ApplyRulesDialog`. The count comes from the API's dry run, so it is exactly what applying
 * changes, and nothing changes before the person confirms it. With `offer` nothing shows unless
 * some transactions would change. `useRuleApply` refreshes the screens the run changed.
 */
export function RuleApplySheet({ target, ruleName, offer = false, onClose }: {
  target: RuleApplyTarget
  /** The rule's name, when applying one rule. */
  ruleName?: string
  offer?: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const count = useRuleApplyCount(target)
  const apply = useRuleApply()
  const { state } = apply
  const counting = count.isFetching
  const canApply = !counting && count.isSuccess && count.data > 0
  const nothingToOffer = offer && state.phase === 'idle' && !counting && !canApply

  useEffect(() => {
    if (nothingToOffer) onClose()
  }, [nothingToOffer, onClose])

  const started = state.phase !== 'idle'
  const close = () => {
    // The run goes on without the sheet: what it changed so far shows at once.
    if (state.phase === 'running') apply.refresh()
    onClose()
  }
  const open = started || !offer || canApply

  return (
    <Sheet
      closeLabel={t('common.close')}
      footer={started || !canApply ? (
        <View style={styles.actions}>
          {!started && !counting && count.isError ? <Button label={t('common.retry')} onPress={() => void count.refetch()} variant="secondary" /> : null}
          <Button label={t('rules.apply.close')} onPress={close} variant="secondary" />
        </View>
      ) : (
        <View style={styles.actions}>
          <Button label={t(offer ? 'rules.apply.notNow' : 'common.cancel')} onPress={onClose} variant="secondary" />
          <Button
            label={t('rules.apply.confirm', { count: count.data })}
            onPress={() => void apply.start(target)}
          />
        </View>
      )}
      onClose={close}
      title={target === 'all' ? t('rules.apply.allTitle') : t('rules.apply.title', { name: ruleName ?? '' })}
      visible={open}
    >
      <View style={styles.body}>
        {started ? (
          <>
            {state.phase === 'running' ? <Text variant="body">{t('rules.apply.running')}</Text> : null}
            <Text accessibilityLiveRegion="polite" variant={state.phase === 'running' ? 'meta' : 'body'}>{applyMessage(state, locale, t)}</Text>
            {state.phase === 'running' || state.phase === 'background' ? <Text tone="muted" variant="meta">{t('rules.apply.backgroundHint')}</Text> : null}
          </>
        ) : (
          <>
            <Text accessibilityLiveRegion="polite" accessibilityRole={count.isError && !counting ? 'alert' : undefined} variant="body">
              {counting
                ? t('rules.apply.counting')
                : count.isError ? t('rules.apply.countError') : canApply ? t('rules.apply.description', { count: count.data }) : t('rules.apply.nothing')}
            </Text>
            {canApply ? <Text tone="muted" variant="meta">{t(target === 'all' ? 'rules.apply.allScopeHint' : 'rules.apply.scopeHint')}</Text> : null}
          </>
        )}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { gap: themeTokens.spacing[2], paddingBottom: themeTokens.spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: themeTokens.spacing[2] },
})
