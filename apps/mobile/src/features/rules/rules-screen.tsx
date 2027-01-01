import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, RefreshControl, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { ListRow } from '@/components/ui/list-row'
import { OptionSheet, type SheetOption } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { Toggle } from '@/components/ui/toggle'
import { useIosAnnouncement } from '@/components/ui/use-ios-announcement'
import { SettingsGroup, SettingsLoading, SettingsNotice, SettingsPage, SettingsSection } from '@/features/more/settings-ui'
import { TextField } from '@/features/transactions/form-field'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { MAX_RULES_PER_HOUSEHOLD } from './rules-contract'
import { searchRules, type RuleListItem } from './rules-view-model'

export type RulesViewState =
  | { status: 'loading' | 'error' | 'invalid-response' | 'access-transition' }
  | { status: 'loaded' | 'refresh-error'; rules: readonly RuleListItem[]; refreshing?: boolean }

type RuleMenuItem = 'edit' | 'up' | 'down' | 'delete'

/**
 * Settings › Rules (web `components/settings/Rules.tsx`): the household's rules in run order, each
 * with what it does and an active switch, a search, and in every rule's menu where it runs. Import
 * and export stay on web. A rule with a part this build does not know says to edit it on web.
 * `readOnly` is someone the API takes no change from: the list and the search, nothing to change.
 */
export function RulesScreen({
  state,
  readOnly = false,
  pending = false,
  onBack,
  onRetry,
  onCreate,
  onOpenRule,
  onToggleActive,
  onMove,
  onDelete,
  onApplyAll,
  offer,
}: {
  state: RulesViewState
  readOnly?: boolean
  pending?: boolean
  onBack: () => void
  onRetry: () => void | Promise<void>
  onCreate: () => void
  onOpenRule: (rule: RuleListItem) => void
  onToggleActive: (ruleId: number, active: boolean) => void
  onMove: (rule: RuleListItem, direction: 'up' | 'down') => void
  onDelete: (ruleId: number) => void
  onApplyAll: () => void
  /** Writers can browse preset countries even when the household is at the limit. */
  offer?: (atLimit: boolean) => ReactNode
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [menuRuleId, setMenuRuleId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const loaded = state.status === 'loaded' || state.status === 'refresh-error'
  const rules = loaded ? state.rules : []
  const shown = searchRules(rules, search)
  const searching = search.trim() !== ''
  useIosAnnouncement(rules.length > 0 && shown.length === 0 ? t('rules.noResults') : null)
  if (state.status === 'access-transition') return null
  const atLimit = rules.length >= MAX_RULES_PER_HOUSEHOLD
  const menuIndex = rules.findIndex((rule) => rule.id === menuRuleId)
  const menuRule = menuIndex < 0 ? null : rules[menuIndex]

  const confirmDelete = (rule: RuleListItem) => {
    Alert.alert(t('rules.deleteTitle', { name: rule.name }), t('rules.deleteMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('rules.delete'), style: 'destructive', onPress: () => onDelete(rule.id) },
    ])
  }

  const openRule = (rule: RuleListItem) => {
    if (rule.editable) onOpenRule(rule)
    else Alert.alert(t('rules.readOnlyTitle'), t('rules.readOnlyMessage'))
  }

  // A place in a filtered list is not a place in the run order, so moving waits for the whole list.
  const menuItems: readonly SheetOption<RuleMenuItem>[] = [
    { label: t('rules.edit'), value: 'edit' },
    ...(!searching && menuIndex > 0 ? [{ label: t('rules.moveUp'), value: 'up' as const }] : []),
    ...(!searching && menuIndex < rules.length - 1 ? [{ label: t('rules.moveDown'), value: 'down' as const }] : []),
    { destructive: true, label: t('rules.delete'), value: 'delete' },
  ]
  const onMenuItem = (item: RuleMenuItem) => {
    if (!menuRule) return
    if (item === 'edit') openRule(menuRule)
    else if (item === 'delete') confirmDelete(menuRule)
    else onMove(menuRule, item)
  }

  const row = (rule: RuleListItem) => {
    const notes = [rule.active ? null : t('rules.inactive'), rule.stopProcessing ? t('rules.stops') : null, rule.editable ? null : t('rules.readOnly')].filter(Boolean)
    return (
      <View key={rule.id} style={styles.row} testID={`rule-row-${rule.id}`}>
        <ListRow
          accessibilityLabel={[rule.name, rule.summary, ...notes].join(', ')}
          fullTitle
          leading={<Text tone="muted" variant="amount">{rules.indexOf(rule) + 1}</Text>}
          onPress={readOnly ? undefined : () => openRule(rule)}
          style={styles.summary}
          title={rule.name}
        >
          <Text tone="muted" variant="label">{rule.summary}</Text>
          {notes.length > 0 ? <Text variant="label">{notes.join(' · ')}</Text> : null}
        </ListRow>
        {readOnly ? null : (
          <>
            <Toggle
              accessibilityLabel={t('rules.toggleNamed', { name: rule.name })}
              disabled={pending}
              onValueChange={(next) => onToggleActive(rule.id, next)}
              testID={`rule-active-${rule.id}`}
              value={rule.active}
            />
            <IconButton
              accessibilityLabel={t('rules.rowActions', { name: rule.name })}
              disabled={pending}
              icon="more-horizontal"
              onPress={() => setMenuRuleId(rule.id)}
              style={styles.menu}
              testID={`rule-menu-${rule.id}`}
            />
          </>
        )}
      </View>
    )
  }

  return (
    <SettingsPage
      backLabel={t('rules.back')}
      onBack={onBack}
      primaryAction={readOnly ? undefined : <Button disabled={!loaded || pending || atLimit} icon="plus" label={t('rules.create')} onPress={onCreate} testID="rules-create" />}
      refreshControl={loaded ? <RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={onRetry} tintColor={palette.primary} /> : undefined}
      section="rules"
    >
      <SettingsSection first title={t('rules.title')} description={t('rules.description')}>
        {state.status === 'loading' ? <SettingsLoading label={t('rules.loading')} /> : null}
        {state.status === 'error' || state.status === 'invalid-response' ? (
          <SettingsNotice
            action={<Button label={t('common.retry')} onPress={() => void onRetry()} size="sm" variant="outline" />}
            alert
            message={t(state.status === 'invalid-response' ? 'rules.invalidMessage' : 'rules.errorMessage')}
            title={t(state.status === 'invalid-response' ? 'rules.invalidTitle' : 'rules.errorTitle')}
          />
        ) : null}
        {loaded ? <>
          {!readOnly && atLimit ? <SettingsNotice message={t('rules.editor.limitReached', { max: MAX_RULES_PER_HOUSEHOLD })} /> : null}
          {readOnly ? null : offer?.(atLimit)}
          {state.status === 'refresh-error' ? (
            <SettingsNotice
              action={<Button label={t('common.retry')} onPress={() => void onRetry()} size="sm" variant="outline" />}
              alert
              message={t('rules.stale')}
            />
          ) : null}
          {!readOnly && rules.some((rule) => rule.active) ? (
            <Button
              accessibilityHint={t('rules.apply.allHint')}
              block
              disabled={pending}
              label={t('rules.apply.all')}
              onPress={onApplyAll}
              testID="rules-apply-all"
              variant="secondary"
            />
          ) : null}
          {rules.length === 0 ? <Text tone="muted" variant="meta">{t(readOnly ? 'rules.none' : 'rules.empty')}</Text> : (
            <>
              <TextField
                autoCapitalize="none"
                autoCorrect={false}
                clearButtonMode="while-editing"
                label={t('rules.searchLabel')}
                onChangeText={setSearch}
                placeholder={t('rules.searchPlaceholder')}
                returnKeyType="search"
                testID="rules-search"
                value={search}
              />
              {readOnly || rules.length < 2 ? null : <Text tone="muted" variant="meta">{t(searching ? 'rules.orderFiltered' : 'rules.orderHint')}</Text>}
              {shown.length === 0
                ? <Text accessibilityLiveRegion="polite" tone="muted" variant="meta">{t('rules.noResults')}</Text>
                : <SettingsGroup testID="rules-list">{shown.map(row)}</SettingsGroup>}
            </>
          )}
        </> : null}
      </SettingsSection>

      <OptionSheet
        mode="menu"
        onClose={() => setMenuRuleId(null)}
        onSelect={onMenuItem}
        options={menuItems}
        title={menuRule?.name ?? ''}
        visible={menuRule !== null}
      />
    </SettingsPage>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2], paddingHorizontal: themeTokens.layout.screenPadding },
  summary: { flex: 1, minWidth: 0 },
  // The 44pt square reaches past its glyph; pull it so the glyph ends with the page's edge.
  menu: { marginRight: -themeTokens.spacing[3] },
})
