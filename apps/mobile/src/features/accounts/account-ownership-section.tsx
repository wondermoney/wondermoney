import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { Text } from '@/components/ui/text'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'

import { ownershipMembers, ownershipRequest, ownershipTotal, type AccountOwnershipDto, type AccountOwnershipMemberDto, type OwnershipState } from './account-ownership-contract'
import { memberName, StaticRow } from './account-sharing-section'

/** The split the edit screen shows. `hidden`: a household of one, or an API from before splits. */
export type AccountOwnershipViewState =
  | { status: 'hidden' | 'loading' | 'error' }
  | { status: 'loaded'; ownership: AccountOwnershipDto }

/**
 * Who owns what part of the account, for each member's net worth: off, the account counts for its
 * owner (or as Shared when joint); on, one percentage per member who can see it, adding up to 100%.
 * Only the account owner or the household owner changes it; anyone else reads the shares. Web's
 * `AccountOwnershipField`.
 */
export function AccountOwnershipSection({ view, state, editable, disabled, onChange, onRetry }: Readonly<{
  view: Exclude<AccountOwnershipViewState, { status: 'hidden' }>
  /** Null until the split has loaded. */
  state: OwnershipState | null
  editable: boolean
  disabled: boolean
  onChange: (state: OwnershipState) => void
  onRetry?: () => void
}>) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const percent = (value: number) => formatNumber(value / 100, locale, { style: 'percent', maximumFractionDigits: 2 })
  const nameOf = (member: AccountOwnershipMemberDto) => memberName(member) ?? member.displayName
  const ownership = view.status === 'loaded' ? view.ownership : null

  const body = () => {
    if (view.status === 'loading') return <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('accountDetail.loading')}</Text>
    if (!ownership || !state) {
      return <Notice action={onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" /> : undefined} message={t('accountEdit.ownership.loadError')} />
    }
    if (!editable) {
      const owner = ownership.members.find((member) => member.isAccountOwner)
      return (
        <>
          {ownership.isSplit ? (
            <FormGroup>
              {ownership.members.filter((member) => member.percent > 0).map((member) => <StaticRow key={member.appuserKey} label={nameOf(member)} value={percent(member.percent)} />)}
            </FormGroup>
          ) : (
            <Text variant="body">{ownership.isJoint ? t('accountEdit.ownership.notSplitJoint') : t('accountEdit.ownership.notSplit', { name: owner ? nameOf(owner) : '' })}</Text>
          )}
          <Text tone="muted" variant="label">{t('accountEdit.ownership.managerOnly')}</Text>
        </>
      )
    }
    const check = ownershipRequest(ownership.members, state)
    return (
      <>
        <FormGroup>
          <FormSwitchRow
            key="split"
            disabled={disabled}
            hint={ownership.isJoint ? t('accountEdit.ownership.splitDescriptionJoint') : t('accountEdit.ownership.splitDescription')}
            label={t('accountEdit.ownership.split')}
            onValueChange={(split) => onChange({ ...state, split })}
            testID="account-ownership-split"
            value={state.split}
          />
          {state.split ? ownershipMembers(ownership.members).map((member) => (
            <FormTextRow
              key={member.appuserKey}
              accessibilityLabel={t('accountEdit.ownership.percentLabel', { name: nameOf(member) })}
              editable={!disabled}
              keyboardType="decimal-pad"
              label={`${nameOf(member)} (%)`}
              maxLength={6}
              onChangeText={(text) => onChange({ ...state, percents: { ...state.percents, [member.appuserKey]: text } })}
              placeholder="0"
              value={state.percents[member.appuserKey] ?? ''}
            />
          )) : null}
        </FormGroup>
        {state.split ? (
          <Text accessibilityLiveRegion="polite" testID="account-ownership-total" tone={check.ok ? 'muted' : 'destructive'} variant="label">
            {check.ok || check.error === 'total' ? t('accountEdit.ownership.total', { total: percent(ownershipTotal(ownership.members, state) / 100) }) : t('accountEdit.ownership.invalid')}
          </Text>
        ) : null}
      </>
    )
  }

  return (
    <View style={styles.section} testID="account-ownership">
      <Text accessibilityRole="header" variant="heading">{t('accountEdit.ownership.title')}</Text>
      <Text tone="muted" variant="meta">{t('accountEdit.ownership.description')}</Text>
      {body()}
      {ownership && ownership.formerMembersPercent > 0 ? (
        <Text tone="muted" variant="label">{t('accountEdit.ownership.formerMembers', { percent: percent(ownership.formerMembersPercent) })}</Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({ section: { gap: themeTokens.spacing[2] } })
