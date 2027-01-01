import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { accountMark, EntityMark } from '@/components/ui/entity-mark'
import { FormBar } from '@/components/ui/form-bar'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Icon } from '@/components/ui/icon'
import { List, ListRow } from '@/components/ui/list-row'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text as UiText } from '@/components/ui/text'
import { FormNotice } from '@/features/transactions/form-field'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { BudgetFailure, BudgetLoading } from './budgets-screen'
import type { BudgetAccountsWriteFailure } from './use-budget-accounts-mutation'

export type BudgetAccountOption = Readonly<{ id: number; name: string | null }>

export type BudgetAccountsScreenProps = Readonly<{
  status: 'loading' | 'error' | 'not-found' | 'ready'
  accounts: readonly BudgetAccountOption[]
  linkedIds: readonly number[]
  pending: boolean
  failure: BudgetAccountsWriteFailure | null
  /** A household budget left the member's private accounts out of `accounts`: say why. */
  privateAccountsHidden?: boolean
  /** The accounts shown are older ones: saving waits until they were read again. */
  refreshFailed?: boolean
  refreshing?: boolean
  /** Something differs from what the budget has. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRefresh: () => void | Promise<void>
  onSubmit?: (accountKeys: readonly number[]) => Promise<void>
}>

export function BudgetAccountsScreen(props: BudgetAccountsScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (props.status === 'loading') return <BudgetLoading label={t('budgetAccounts.loading')} palette={palette} />
  if (props.status === 'not-found') return <BudgetFailure title={t('budgetMonth.notFoundTitle')} message={t('budgetMonth.notFoundMessage')} onBack={props.onBack} palette={palette} />
  if (props.status === 'error') return <BudgetFailure title={t('budgetAccounts.errorTitle')} message={t('budgetAccounts.errorMessage')} onRetry={props.onRefresh} onBack={props.onBack} palette={palette} />
  if (!props.onSubmit) {
    const linked = props.accounts.filter(account => props.linkedIds.includes(account.id))
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar closeLabel={t('common.close')} onClose={props.onBack} title={t('budgetAccounts.title')} />
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.page}>
            {linked.length ? (
              <List divided>
                {linked.map(account => (
                  <ListRow key={account.id} title={account.name ?? t('accounts.unnamed')} fullTitle />
                ))}
              </List>
            ) : <UiText tone="muted" variant="body">{t('goals.noLinkedAccounts')}</UiText>}
          </View>
        </ScrollView>
      </SafeAreaView>
    )
  }
  return <BudgetAccountsForm {...props} onSubmit={props.onSubmit} palette={palette} />
}

function BudgetAccountsForm({ accounts, linkedIds, pending, failure, privateAccountsHidden = false, refreshFailed = false, refreshing = false, onDirtyChange, onBack, onRefresh, onSubmit, palette }: Omit<BudgetAccountsScreenProps, 'status'> & { palette: Palette; onSubmit: NonNullable<BudgetAccountsScreenProps['onSubmit']> }) {
  const { t } = useTranslation()
  // What the person changed, not the whole set: when the accounts are read again, their ticks stay
  // and an account linked meanwhile does too.
  const [changes, setChanges] = useState<ReadonlyMap<number, boolean>>(new Map())
  const linked = new Set(linkedIds)
  const isSelected = (id: number) => changes.get(id) ?? linked.has(id)
  const added = accounts.map((account) => account.id).filter((id) => !linked.has(id) && isSelected(id))
  const selected = [...linkedIds.filter(isSelected), ...added]
  const dirty = added.length > 0 || selected.length !== linkedIds.length
  useReportDirty(dirty, onDirtyChange)

  const toggle = (id: number) => {
    if (pending) return
    setChanges((current) => {
      const next = new Map(current)
      const on = !(current.get(id) ?? linked.has(id))
      // Put back is no change: it must not outvote what somebody else links meanwhile.
      if (on === linked.has(id)) next.delete(id)
      else next.set(id, on)
      return next
    })
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={() => void onSubmit(selected)}
        saveDisabled={!dirty || pending || refreshFailed || refreshing}
        saveLabel={pending ? t('budgetAccounts.saving') : t('budgetAccounts.save')}
        saving={pending}
        title={t('budgetAccounts.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <UiText tone="muted" variant="meta">{t('budgetAccounts.helper')}</UiText>
          {privateAccountsHidden ? <UiText tone="muted" variant="meta">{t('budgetAccounts.privateHidden')}</UiText> : null}
          {failure ? <FormNotice tone="destructive">{t(`budgetAccounts.failures.${failure}`)}</FormNotice> : null}
          {refreshFailed ? (
            <View style={styles.stale}>
              <FormNotice inPlace tone="destructive">{`${t('budgetAccounts.errorTitle')}. ${t('budgetAccounts.errorMessage')}.`}</FormNotice>
              <Button label={t('common.retry')} loading={refreshing} onPress={() => void onRefresh()} size="sm" variant="outline" />
            </View>
          ) : null}
          {accounts.length === 0 ? (
            <UiText tone="muted" variant="body">{t('budgetAccounts.none')}</UiText>
          ) : (
            <View accessibilityRole="list" style={[styles.list, { borderColor: palette.border }]}>
              {accounts.map((account, index) => (
                <AccountCheckRow
                  key={account.id}
                  checked={isSelected(account.id)}
                  disabled={pending}
                  first={index === 0}
                  label={account.name ?? t('accounts.unnamed')}
                  onPress={() => toggle(account.id)}
                />
              ))}
            </View>
          )}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/** One account as a 56pt form row: its mark, its name, and a checkbox on the right. */
function AccountCheckRow({ label, checked, disabled, first, onPress }: { label: string; checked: boolean; disabled: boolean; first: boolean; onPress: () => void }) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        !first && { borderTopWidth: 1, borderTopColor: palette.border },
        focused && { borderWidth: 2, borderColor: palette.ring, borderRadius: themeTokens.radius.xl },
        pressed && { backgroundColor: palette.muted },
        disabled && styles.disabled,
      ]}
    >
      <EntityMark {...accountMark({ institutionName: null, type: null })} size="sm" />
      <UiText numberOfLines={2} style={styles.rowLabel} variant="body">{label}</UiText>
      <View style={[styles.checkbox, { borderColor: checked ? palette.primary : palette.input, backgroundColor: checked ? palette.primary : 'transparent' }]}>
        {checked ? <Icon color={palette.primaryForeground} name="check" size={themeTokens.size.iconSmall} weight="semibold" /> : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  stale: { alignItems: 'flex-start', gap: themeTokens.spacing[2] },
  list: { borderWidth: 1, borderRadius: themeTokens.radius.xl, overflow: 'hidden' },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[2] },
  rowLabel: { flex: 1 },
  checkbox: { width: 24, height: 24, borderWidth: 2, borderRadius: themeTokens.radius.sm, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
})
