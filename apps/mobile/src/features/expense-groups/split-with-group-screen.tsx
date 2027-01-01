import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Text } from '@/components/ui/text'
import { mapCategories } from '@/features/categories/categories-view-model'
import { useCategories } from '@/features/categories/use-categories'
import { useStaysAllowed } from '@/features/household/use-form-write-access'
import { transactionTitle } from '@/features/transactions/transaction-title'
import { splitTotalUnits, unitsToNumber } from '@/features/transactions/transactions-split-view-model'
import type { TransactionViewModel } from '@/features/transactions/transactions-view-model'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { formatTransactionMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { useChangedSinceSent, useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { type ExpenseGroupDto, SPLIT_METHODS, type SplitMethod } from './expense-groups-contract'
import {
  categoryChoices,
  classifyGroupFailure,
  draftFromExpense,
  groupShareOf,
  payerOptions,
  percentToDecimal,
  previewShares,
  type ShareDraft,
  startShareDraft,
  toShareLines,
} from './expense-groups-view-model'
import { useExpenseGroups, useGroupExpense, useShareExpense, useUnshareExpense } from './use-expense-groups'

export type SplitWithGroupScreenProps = Readonly<{
  transaction: TransactionViewModel
  locale: string
  /** False for a household viewer: the shares show, nothing can be changed. */
  canWrite: boolean
  onClose: () => void
}>

type SplitWithGroupFormProps = SplitWithGroupScreenProps & Readonly<{
  /** The group to share in, when the person came from its page; otherwise they pick one. */
  group?: ExpenseGroupDto
  /** After the shares are saved or taken away. `onClose` is for leaving without that. */
  onSaved: () => void
  /** Something differs from the shares the form opened with. */
  onDirtyChange: (dirty: boolean) => void
  /** Told while a change is being saved, when the screen around the form must stay open. */
  onPendingChange: (pending: boolean) => void
}>

/** "Split with group" full screen, from a transaction's detail. */
export function SplitWithGroupScreen(props: SplitWithGroupScreenProps) {
  const [pending, setPending] = useState(false)
  const [dirty, setDirty] = useState(false)
  const close = useDiscardOnClose({ dirty, busy: pending, onClose: props.onClose })
  return (
    <Modal animationType="slide" onRequestClose={() => void close()} presentationStyle="fullScreen" visible>
      <SplitWithGroupForm {...props} onClose={() => void close()} onDirtyChange={setDirty} onPendingChange={setPending} onSaved={props.onClose} />
    </Modal>
  )
}

/**
 * "Split with group": the group, who paid (someone of the household), how it is shared (equally, by
 * amount or by percentage) and between whom, with what is left to assign worked out live by the
 * API's own rules, and the category every share goes in. A transaction already shared shows its
 * current shares first; the form edits them, and "Stop sharing" at the bottom makes it whole again.
 * A household viewer sees the shares only.
 */
export function SplitWithGroupForm({ transaction, locale, canWrite: writable, group: ownGroup, onClose, onSaved, onDirtyChange, onPendingChange }: SplitWithGroupFormProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { hidden: amountsHidden } = usePrivacyMode()
  const shared = groupShareOf(transaction)
  const groups = useExpenseGroups({ enabled: !ownGroup })
  const share = useShareExpense()
  const unshare = useUnshareExpense()
  // The group someone picked; until then a shared transaction's own, or the only one on offer.
  const [chosenGroupId, setChosenGroupId] = useState<number | null>(null)
  const existing = useGroupExpense(shared?.expenseGroupKey ?? null, transaction.id)
  const canWrite = useStaysAllowed(writable)
  const editing = canWrite
  // The shares take the place of a split by category, and "Stop sharing" doesn't bring it back.
  const replacesSplit = editing && !shared && transaction.isSplit
  // What the person changed; until then the draft is the existing share's, or the group's default.
  const [editedDraft, setEditedDraft] = useState<ShareDraft | null>(null)
  const categories = useCategories()
  // The category someone picked; until then the transaction's own, which a save leaves out.
  const [chosenCategoryId, setChosenCategoryId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const allGroups = ownGroup ? [ownGroup] : groups.data?.groups ?? []
  // A shared transaction stays in its group; a new share is offered only groups still in use.
  const choices = shared ? allGroups.filter((group) => group.expenseGroupKey === shared.expenseGroupKey) : allGroups.filter((group) => !group.archived)
  const groupId = shared?.expenseGroupKey ?? chosenGroupId ?? (choices.length === 1 ? choices[0]!.expenseGroupKey : null)
  const group: ExpenseGroupDto | null = choices.find((item) => item.expenseGroupKey === groupId) ?? null
  const startingDraft = shared
    ? (existing.data ? draftFromExpense(existing.data.expense, locale) : null)
    : (group ? startShareDraft(group) : null)
  const draft = editedDraft ?? startingDraft

  const total = splitTotalUnits(transaction)
  const currency = transaction.settlementCurrency
  const categoryOptions = editing && categories.data && categories.data.categories.length > 0 ? categoryChoices(mapCategories(categories.data, t, locale), transaction, t) : []
  // One deleted after it was chosen counts no more.
  const categoryId = categoryOptions.find((option) => option.id === chosenCategoryId)?.id ?? transaction.categoryId
  const ordered = [...(group?.members ?? [])].sort((a, b) => a.position - b.position)
  const lines = draft
    ? ordered.filter((member) => draft.memberIds.includes(member.expenseGroupMemberKey)).map((member) => ({ memberId: member.expenseGroupMemberKey, value: draft.values[member.expenseGroupMemberKey] ?? '' }))
    : []
  const preview = draft ? previewShares(draft.method, total, lines, locale, currency) : null
  const payers = payerOptions(ordered)
  const payerId = payers.find((member) => member.expenseGroupMemberKey === draft?.paidByMemberId)?.expenseGroupMemberKey ?? null
  const pending = share.isPending || unshare.isPending
  useEffect(() => onPendingChange(pending), [onPendingChange, pending])
  // What a draft says, without what was typed for people or a method it no longer uses.
  const contentOf = ({ method, paidByMemberId, memberIds, values }: ShareDraft) => JSON.stringify([method, paidByMemberId,
    ordered.map(({ expenseGroupMemberKey: key }) => key).filter((key) => memberIds.includes(key)).map((key) => [key, method === 'equal' ? '' : (values[key] ?? '').trim()])])
  const content = draft ? contentOf(draft) : null
  const pickedGroup = !shared && choices.length > 1 && chosenGroupId !== null
  const changed = pickedGroup || categoryId !== transaction.categoryId || (startingDraft !== null && content !== contentOf(startingDraft))
  const unsent = useChangedSinceSent([groupId, content, categoryId], !shared && mayHaveBeenSaved(share.error))
  useReportDirty(changed && unsent, onDirtyChange)
  const canSave = editing && canWrite && group !== null && draft !== null && payerId !== null && preview !== null && preview.problem === null && !pending

  const money = (units: bigint) => formatTransactionMoney(unitsToNumber(units), locale, currency, amountsHidden)
  const failure = (caught: unknown) => t(`expenseGroups.errors.${classifyGroupFailure(caught)}`)

  const chooseGroup = (next: number) => {
    setError(null)
    setChosenGroupId(next)
    // Another group has other people: start over from its default.
    setEditedDraft(null)
  }
  const update = (change: Partial<ShareDraft>) => {
    if (!group || !draft) return
    setError(null)
    if (!shared) setChosenGroupId(group.expenseGroupKey)
    setEditedDraft({ ...draft, ...change })
  }
  const toggle = (memberId: number, included: boolean) => {
    if (!draft) return
    const memberIds = included ? [...draft.memberIds, memberId] : draft.memberIds.filter((id) => id !== memberId)
    update({ memberIds })
  }

  const save = async () => {
    if (!canSave || !group || !draft || !preview || payerId === null) return
    setError(null)
    const newCategoryId = categoryId !== null && categoryId !== transaction.categoryId ? categoryId : null
    try {
      await share.mutateAsync({
        groupId: group.expenseGroupKey,
        share: {
          transactionId: transaction.id,
          paidByMemberId: payerId,
          method: draft.method,
          shares: toShareLines(draft.method, lines, preview),
          ...(newCategoryId !== null ? { categoryId: newCategoryId } : {}),
        },
      })
      onSaved()
    } catch (caught) {
      // The API does not say what it did not find, and the category may be it.
      const maybeCategory = newCategoryId !== null && classifyGroupFailure(caught) === 'not-found'
      if (maybeCategory) void categories.refetch()
      setError(maybeCategory ? t('expenseGroups.split.notFound') : failure(caught))
    }
  }

  const confirmStop = () => {
    if (!shared) return
    Alert.alert(t('expenseGroups.split.stopTitle'), t('expenseGroups.split.stopMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('expenseGroups.split.stopSharing'),
        style: 'destructive',
        onPress: () => {
          setError(null)
          unshare.mutateAsync({ groupId: shared.expenseGroupKey, transactionId: transaction.id })
            .then(onSaved)
            .catch((caught: unknown) => setError(failure(caught)))
        },
      },
    ])
  }

  const percentText = (hundredths: bigint) => formatNumber(Number(percentToDecimal(hundredths)), locale)
  const remainingCopy = (() => {
    if (!preview || !draft || draft.method === 'equal') return null
    // Nothing typed yet: the whole amount is plainly unassigned, no need to say so.
    if (preview.lines.every((line) => line.units === null && line.percent === null)) return null
    if (draft.method === 'amounts') {
      if (preview.remaining === 0n) return t('expenseGroups.split.balanced')
      return preview.remaining > 0n
        ? t('expenseGroups.split.remaining', { amount: money(preview.remaining) })
        : t('expenseGroups.split.over', { amount: money(-preview.remaining) })
    }
    if (preview.remaining === 0n) return t('expenseGroups.split.balanced')
    return preview.remaining > 0n
      ? t('expenseGroups.split.remainingPercent', { percent: percentText(preview.remaining) })
      : t('expenseGroups.split.overPercent', { percent: percentText(-preview.remaining) })
  })()
  const problemCopy = preview?.problem === 'no-people' || preview?.problem === 'zero-share' || preview?.problem === 'no-amount'
    ? t(`expenseGroups.split.problems.${preview.problem}`)
    : null

  const methodLabels: Record<SplitMethod, string> = {
    equal: t('expenseGroups.split.methods.equal'),
    amounts: t('expenseGroups.split.methods.amounts'),
    percentages: t('expenseGroups.split.methods.percentages'),
  }

  return (
    <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('expenseGroups.split.close')}
        onClose={onClose}
        onSave={editing && canWrite ? () => void save() : undefined}
        saveDisabled={!canSave}
        saveLabel={t('expenseGroups.split.save')}
        saving={share.isPending}
        testID="split-with-group"
        title={t('expenseGroups.split.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.summary}>
          <Text numberOfLines={2} variant="bodyStrong">{transactionTitle(transaction, t) ?? t('transactions.unnamed')}</Text>
          <Amount currency={currency} locale={locale} size="amountLarge" value={total === null ? null : unitsToNumber(total)} />
          {replacesSplit ? <Text tone="muted" variant="meta">{t('expenseGroups.split.replacesSplit')}</Text> : null}
        </View>

        {shared ? (
          <View style={styles.section} testID="split-with-group-current">
            <Text accessibilityRole="header" variant="metaStrong">{t('expenseGroups.split.current')}</Text>
            <View style={[styles.group, { borderColor: palette.border }]}>
              {shared.shares.map((line, index) => (
                <View key={line.memberKey} style={[styles.line, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }]}>
                  <View style={styles.flex}>
                    <Text variant="meta">{line.name}</Text>
                    {!line.isHouseholdMember ? <Text tone="muted" variant="label">{t('expenseGroups.outsideHousehold')}</Text> : null}
                  </View>
                  <Amount currency={currency} locale={locale} size="amount" value={line.amount} />
                </View>
              ))}
            </View>
            {existing.data && group ? (
              <Text tone="muted" variant="meta">
                {t('expenseGroups.split.paidByInGroup', { name: ordered.find((member) => member.expenseGroupMemberKey === existing.data.expense.paidByMemberKey)?.name ?? t('expenseGroups.someone'), group: group.name })}
              </Text>
            ) : null}
          </View>
        ) : null}

        {editing ? (
          groups.isLoading ? (
            <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('expenseGroups.loading')}</Text>
          ) : groups.isError && !groups.data ? (
            <View accessibilityRole="alert" style={styles.inline}>
              <Text tone="muted" variant="meta">{t('expenseGroups.split.groupsError')}</Text>
              <Button label={t('common.retry')} onPress={() => void groups.refetch()} size="sm" variant="outline" />
            </View>
          ) : choices.length === 0 ? (
            <Text tone="muted" variant="meta">{t('expenseGroups.split.noGroups')}</Text>
          ) : (
            <>
              <FormGroup>
                <FormSelectRow
                  disabled={pending || shared !== null || ownGroup !== undefined}
                  label={t('expenseGroups.split.group')}
                  onChange={chooseGroup}
                  options={choices.map((item) => ({ value: item.expenseGroupKey, label: item.name }))}
                  placeholder={t('expenseGroups.split.choose')}
                  value={group?.expenseGroupKey ?? null}
                />
                {group && draft ? (
                  <FormSelectRow
                    disabled={pending}
                    label={t('expenseGroups.split.paidBy')}
                    onChange={(value) => update({ paidByMemberId: value })}
                    options={payers.map((member) => ({ value: member.expenseGroupMemberKey, label: member.isYou ? t('expenseGroups.youNamed', { name: member.name }) : member.name }))}
                    placeholder={t('expenseGroups.split.choose')}
                    value={payerId}
                  />
                ) : null}
              </FormGroup>

              {shared && !draft && existing.isPending ? (
                <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('loading')}</Text>
              ) : null}
              {shared && !draft && existing.isError ? (
                <View accessibilityRole="alert" style={styles.inline}>
                  <Text tone="muted" variant="meta">{t('expenseGroups.split.shareLoadError')}</Text>
                  <Button disabled={existing.isFetching} label={t('common.retry')} onPress={() => void existing.refetch()} size="sm" variant="outline" />
                </View>
              ) : null}
              {group && draft && preview ? (
                <View style={styles.section}>
                  <SegmentedControl
                    accessibilityLabel={t('expenseGroups.split.method')}
                    fill
                    onChange={(method) => update({ method })}
                    options={SPLIT_METHODS.map((method) => ({ value: method, label: methodLabels[method] }))}
                    value={draft.method}
                  />
                  <FormGroup testID="split-with-group-people">
                    {ordered.map((member, index) => {
                      const included = draft.memberIds.includes(member.expenseGroupMemberKey)
                      const lineIndex = lines.findIndex((line) => line.memberId === member.expenseGroupMemberKey)
                      const result = lineIndex >= 0 ? preview.lines[lineIndex] : undefined
                      const name = member.isYou ? t('expenseGroups.youNamed', { name: member.name }) : member.name
                      const shareText = result?.units != null && (draft.method !== 'amounts') ? money(result.units) : null
                      return (
                        <View key={member.expenseGroupMemberKey}>
                          <FormSwitchRow
                            accessibilityLabel={t('expenseGroups.split.include', { name: member.name })}
                            disabled={pending}
                            hint={[member.isHouseholdMember ? null : t('expenseGroups.outsideHousehold'), included ? shareText : null].filter(Boolean).join(' · ') || undefined}
                            label={name}
                            onValueChange={(value) => toggle(member.expenseGroupMemberKey, value)}
                            testID={`split-with-group-include-${index}`}
                            value={included}
                          />
                          {included && draft.method !== 'equal' ? (
                            <FormTextRow
                              accessibilityLabel={t(draft.method === 'amounts' ? 'expenseGroups.split.amountOf' : 'expenseGroups.split.percentOf', { name: member.name })}
                              editable={!pending}
                              error={result?.error ? t(`expenseGroups.split.lineErrors.${result.error}`) : null}
                              keyboardType="decimal-pad"
                              label={draft.method === 'amounts' ? t('expenseGroups.split.amount') : t('expenseGroups.split.percent')}
                              onChangeText={(value) => update({ values: { ...draft.values, [member.expenseGroupMemberKey]: value } })}
                              placeholder="0"
                              value={draft.values[member.expenseGroupMemberKey] ?? ''}
                            />
                          ) : null}
                        </View>
                      )
                    })}
                  </FormGroup>
                  {remainingCopy ? (
                    <Text accessibilityLiveRegion="polite" testID="split-with-group-remaining" tone={preview.remaining === 0n ? 'muted' : 'warning'} variant="meta">{remainingCopy}</Text>
                  ) : null}
                  {problemCopy ? <Text accessibilityRole="alert" tone="warning" variant="meta">{problemCopy}</Text> : null}
                  {ordered.some((member) => !member.isHouseholdMember && draft.memberIds.includes(member.expenseGroupMemberKey)) ? (
                    <Text tone="muted" variant="label">{t('expenseGroups.split.outsiderHint')}</Text>
                  ) : null}
                  {categoryOptions.length > 0 ? (
                    <FormGroup>
                      <FormSelectRow
                        disabled={pending}
                        hint={t('expenseGroups.split.categoryHint')}
                        label={t('expenseGroups.split.category')}
                        onChange={(value) => { setError(null); setChosenCategoryId(value) }}
                        options={categoryOptions.map((option) => ({ value: option.id, label: option.name, leading: <EntityMark icon={{ name: option.icon, bgColor: option.color }} size="sm" /> }))}
                        placeholder={t('transactions.split.uncategorized')}
                        value={categoryId}
                      />
                    </FormGroup>
                  ) : null}
                  {shared && canWrite ? (
                    <View style={styles.danger}>
                      <Button disabled={pending} icon="x" label={t('expenseGroups.split.stopSharing')} loading={unshare.isPending} onPress={confirmStop} variant="destructive-quiet" />
                      <Text tone="muted" variant="meta">{t('expenseGroups.split.stopSharingHelper')}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </>
          )
        ) : null}

        {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
      </FormScrollView>
    </FullScreenSafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1, gap: 2 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[6], ...paddedPageColumn },
  summary: { gap: themeTokens.spacing[2] },
  section: { gap: themeTokens.spacing[3] },
  group: { borderWidth: 1, borderRadius: themeTokens.radius.lg, overflow: 'hidden' },
  line: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  inline: { gap: themeTokens.spacing[2], alignItems: 'flex-start' },
  danger: { marginTop: themeTokens.spacing[6], gap: themeTokens.spacing[1] },
})
