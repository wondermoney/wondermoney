import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { BackControl } from '@/components/ui/back-control'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { IconButton } from '@/components/ui/icon-button'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { SaveCheckNotice } from '@/components/ui/save-check-notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { OptionSheet, Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import type { AccountCurrencyDto } from '@/features/accounts/offline-account-contract'
import type { CategoryDto } from '@/features/categories/categories-contract'
import { Failure, Loading } from '@/features/loans/loans-screen'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { maybeSaved, useSaveCheck } from '@/lib/api/use-save-check'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { useChangedSinceSent, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import {
  type ExpenseGroupDto,
  type ExpenseGroupMemberDto,
  freezeHouseholdPerson,
  freezePerson,
  type GroupBalancesDto,
  type GroupExpenseDto,
  type GroupSettlementDto,
  MEMBER_NAME_MAX,
} from './expense-groups-contract'
import { balanceStanding, classifyGroupFailure, describePayment, everyoneSettled, memberName } from './expense-groups-view-model'
import { AddGroupExpenseScreen } from './add-group-expense-screen'
import { ExpenseGroupEditSheet } from './expense-group-edit-sheet'
import { ExpenseGroupPersonSheet } from './expense-group-person-sheet'
import { RecordSettlementScreen, type SettlementPrefill } from './record-settlement-screen'
import { useAddGroupMember, useDeleteExpenseGroup, useDeleteSettlement, useRemoveGroupMember, useSavedInGroups, useUpdateExpenseGroup, useUpdateGroupMember } from './use-expense-groups'
import { YourPositionLead } from './your-position-lead'

export type ExpenseGroupDetailState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'not-found' }
  | {
    status: 'loaded'
    group: ExpenseGroupDto
    balances: GroupBalancesDto | null
    balancesFailed: boolean
    expenses: readonly GroupExpenseDto[] | null
    expensesFailed: boolean
    settlements: readonly GroupSettlementDto[] | null
    settlementsFailed: boolean
    refreshing: boolean
  }

type PersonDialog = Readonly<{ kind: 'menu' | 'edit'; member: ExpenseGroupMemberDto }>

type Props = Readonly<{
  state: ExpenseGroupDetailState
  canWrite: boolean
  /** Household members not yet in the group. */
  candidates: readonly Readonly<{ appuserKey: number; name: string }>[]
  /** The API's currency list, for the group's currency and a settlement's. */
  currencies: readonly AccountCurrencyDto[]
  /** By key, for the icon of each shared expense. */
  categories?: ReadonlyMap<number, CategoryDto>
  onBack: () => void
  /** The group was deleted, or the reader left it. */
  onLeave: () => void
  onRefresh: () => void | Promise<void>
}>

/**
 * One group: where everyone stands per currency, in "X owes Y" words, with the payments that
 * would settle it; the people; the shared expenses and the settlements. Writers can add a shared
 * expense (not to an archived group), record a settlement (from a suggested payment or from
 * scratch), edit the group's name and currency, add, edit and remove people, archive, and delete a
 * group with no history. A viewer sees the same page without any of those.
 */
export function ExpenseGroupDetailScreen({ state, canWrite, candidates, currencies, categories, onBack, onLeave, onRefresh }: Props) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <Loading label={t('expenseGroups.loading')} />
  if (state.status === 'not-found' || state.status === 'error') {
    return (
      <Failure
        backLabel={t('expenseGroups.backToGroups')}
        fallback="/groups"
        message={t(state.status === 'not-found' ? 'expenseGroups.detail.notFoundMessage' : 'expenseGroups.errorMessage')}
        onBack={onBack}
        onRetry={state.status === 'error' ? onRefresh : undefined}
        title={t(state.status === 'not-found' ? 'expenseGroups.detail.notFoundTitle' : 'expenseGroups.errorTitle')}
      />
    )
  }
  return <LoadedGroup canWrite={canWrite} candidates={candidates} categories={categories} currencies={currencies} onBack={onBack} onLeave={onLeave} onRefresh={onRefresh} state={state} />
}

function LoadedGroup({ state, canWrite, candidates, currencies: currencyChoices, categories, onBack, onLeave, onRefresh }: Omit<Props, 'state'> & Readonly<{ state: Extract<ExpenseGroupDetailState, { status: 'loaded' }> }>) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const { group } = state
  const members = [...group.members].sort((a, b) => a.position - b.position)
  const update = useUpdateExpenseGroup()
  const remove = useDeleteExpenseGroup()
  const addMember = useAddGroupMember()
  const saved = useSavedInGroups()
  const updateMember = useUpdateGroupMember()
  const removeMember = useRemoveGroupMember()
  const deleteSettlement = useDeleteSettlement()
  const [settling, setSettling] = useState<{ prefill: SettlementPrefill | null } | null>(null)
  const [sharing, setSharing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [person, setPerson] = useState<PersonDialog | null>(null)
  const [editing, setEditing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const pending = update.isPending || remove.isPending || addMember.isPending || updateMember.isPending || removeMember.isPending || deleteSettlement.isPending
  const canShare = canWrite && !group.archived
  const someone = t('expenseGroups.someone')
  const nameOf = (memberKey: number) => {
    const member = members.find((item) => item.expenseGroupMemberKey === memberKey)
    return member?.isYou ? t('expenseGroups.you') : memberName(members, memberKey, someone)
  }
  /** A name inside a sentence, where "You" would not fit its grammar. */
  const plainName = (memberKey: number) => memberName(members, memberKey, someone)
  const money = (value: number, currency: string | null) => (currency ? formatMoney(value, { locale, currency }) : String(value))
  const failure = (caught: unknown) => t(`expenseGroups.errors.${classifyGroupFailure(caught)}`)

  /** Over the page: its actions run from the top to the last settlement, and a line in it can be off screen. */
  const refuse = (caught: unknown, reason = failure(caught)) => {
    // The session ended: there is no one to tell.
    if (classifyGroupFailure(caught) !== 'cancelled') Alert.alert(group.name, reason)
  }
  const run = (action: () => Promise<unknown>, onDone?: () => void) => {
    action().then(() => onDone?.()).catch((caught: unknown) => refuse(caught))
  }
  const share = () => setSharing(true)
  const setArchived = (archived: boolean) => run(() => update.mutateAsync({ groupId: group.expenseGroupKey, archived }))

  const confirmDelete = () => {
    Alert.alert(t('expenseGroups.detail.deleteTitle', { name: group.name }), t('expenseGroups.detail.deleteMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('expenseGroups.detail.delete'),
        style: 'destructive',
        onPress: () => {
          remove.mutateAsync(group.expenseGroupKey).then(onLeave).catch((caught: unknown) => {
            // A group with history cannot be deleted; archiving hides it from new expenses instead.
            if (classifyGroupFailure(caught) === 'not-empty') {
              Alert.alert(t('expenseGroups.detail.notEmptyTitle'), t('expenseGroups.detail.notEmptyMessage'), [
                { text: t('common.cancel'), style: 'cancel' },
                ...(group.archived ? [] : [{ text: t('expenseGroups.detail.archive'), onPress: () => setArchived(true) }]),
              ])
              return
            }
            refuse(caught)
          })
        },
      },
    ])
  }

  /** The reader leaves, and goes back to the groups. */
  const confirmLeave = (you: ExpenseGroupMemberDto) => {
    Alert.alert(t('expenseGroups.detail.leaveTitle'), t('expenseGroups.detail.leaveMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('expenseGroups.detail.leave'),
        style: 'destructive',
        onPress: () => {
          removeMember.mutateAsync({ groupId: group.expenseGroupKey, memberId: you.expenseGroupMemberKey }).then(onLeave).catch((caught: unknown) => {
            refuse(caught, classifyGroupFailure(caught) === 'member-in-use' ? t('expenseGroups.errors.member-in-use-you') : undefined)
          })
        },
      },
    ])
  }

  const confirmRemoveMember = (member: ExpenseGroupMemberDto) => {
    Alert.alert(t('expenseGroups.detail.removeTitle', { name: member.name }), t('expenseGroups.detail.removeMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('expenseGroups.detail.remove'), style: 'destructive', onPress: () => run(() => removeMember.mutateAsync({ groupId: group.expenseGroupKey, memberId: member.expenseGroupMemberKey })) },
    ])
  }

  const confirmDeleteSettlement = (settlement: GroupSettlementDto) => {
    Alert.alert(t('expenseGroups.detail.deleteSettlementTitle'), t('expenseGroups.detail.deleteSettlementMessage', { from: plainName(settlement.fromMemberKey), to: plainName(settlement.toMemberKey), amount: money(settlement.amount, settlement.currencyCode) }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('expenseGroups.detail.deleteSettlement'), style: 'destructive', onPress: () => run(() => deleteSettlement.mutateAsync({ groupId: group.expenseGroupKey, settlementId: settlement.expenseGroupSettlementKey })) },
    ])
  }

  const balanceCurrencies = state.balances?.currencies.map((entry) => entry.currencyCode) ?? []

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl onRefresh={() => void onRefresh()} refreshing={state.refreshing} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.header}>
            <BackControl fallback="/groups" label={t('expenseGroups.backToGroups')} onPress={onBack} />
            <PageHeader
              action={canWrite ? (
                <View style={styles.actions}>
                  <IconButton accessibilityLabel={t('expenseGroups.edit.action')} disabled={pending} icon="pencil" onPress={() => setEditing(true)} />
                  <IconButton accessibilityLabel={t('expenseGroups.moreActions')} disabled={pending} icon="more-horizontal" onPress={() => setMenuOpen(true)} />
                </View>
              ) : undefined}
              badge={group.archived ? <Badge label={t('expenseGroups.archived')} tone="muted" /> : undefined}
              title={group.name}
            />
            {group.archived ? <Notice message={t('expenseGroups.detail.archivedNotice')} /> : null}
            <YourPositionLead groups={[group]} locale={locale} />
            {canWrite ? (
              <View style={styles.mainActions}>
                {canShare ? <Button disabled={pending} icon="plus" label={t('expenseGroups.addExpense.action')} onPress={share} /> : null}
                <Button disabled={pending || members.length < 2} icon="hand-coins" label={t('expenseGroups.detail.recordSettlement')} onPress={() => setSettling({ prefill: null })} variant="secondary" />
              </View>
            ) : null}
          </View>

          <Section title={t('expenseGroups.detail.balances')} variant="open">
            {state.balancesFailed ? (
              <Text tone="muted" variant="meta">{t('expenseGroups.detail.sectionError')}</Text>
            ) : !state.balances ? (
              <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('expenseGroups.loading')}</Text>
            ) : state.balances.currencies.length === 0 ? (
              <Text tone="muted" variant="meta">{t('expenseGroups.detail.noBalances')}</Text>
            ) : (
              <View style={styles.stack}>
                {state.balances.currencies.map((entry) => (
                  <View key={entry.currencyCode} style={styles.stack} testID={`expense-group-balances-${entry.currencyCode}`}>
                    {state.balances!.currencies.length > 1 ? <Text variant="metaStrong">{entry.currencyCode}</Text> : null}
                    <List>
                      {members.map((member, index) => {
                        const balance = entry.members.find((item) => item.memberKey === member.expenseGroupMemberKey)?.balance ?? 0
                        const standing = balanceStanding(balance, entry.currencyCode)
                        const words = t(standing === 'settled' ? 'expenseGroups.settledUp' : standing === 'owed' ? 'expenseGroups.detail.isOwedLabel' : 'expenseGroups.detail.owesLabel')
                        const amount = standing === 'settled' ? null : Math.abs(balance)
                        return (
                          <ListRow
                            accessibilityLabel={[nameOf(member.expenseGroupMemberKey), words, amount === null ? null : money(amount, entry.currencyCode)].filter(Boolean).join(', ')}
                            density="comfortable"
                            figure={(
                              <View style={styles.standing}>
                                <Text tone="muted" variant="label">{words}</Text>
                                {amount === null ? null : <Amount currency={entry.currencyCode} locale={locale} size="amount" value={amount} />}
                              </View>
                            )}
                            key={member.expenseGroupMemberKey}
                            separated={index > 0}
                            title={nameOf(member.expenseGroupMemberKey)}
                          />
                        )
                      })}
                    </List>
                    {/* What is left can be too little to pay without everyone being square. */}
                    {entry.payments.length > 0 || everyoneSettled(entry) ? (
                      <Text accessibilityRole="header" variant="metaStrong">{t('expenseGroups.detail.suggestedPayments')}</Text>
                    ) : null}
                    {everyoneSettled(entry) ? (
                      <Text tone="muted" variant="meta">{t('expenseGroups.detail.allSettled')}</Text>
                    ) : entry.payments.map((payment) => {
                      const wording = describePayment(payment, members, someone)
                      const sentence = t(`expenseGroups.detail.payment.${wording.kind}`, { from: wording.from, to: wording.to, amount: money(payment.amount, entry.currencyCode) })
                      return (
                        <View key={`${payment.fromMemberKey}-${payment.toMemberKey}`} style={styles.paymentLine}>
                          <Text style={styles.flex} variant="meta">{sentence}</Text>
                          {canWrite ? (
                            <Button
                              accessibilityLabel={t('expenseGroups.detail.recordPayment', { sentence })}
                              disabled={pending}
                              label={t('expenseGroups.detail.record')}
                              onPress={() => setSettling({ prefill: { ...payment, currencyCode: entry.currencyCode } })}
                              size="sm"
                              variant="outline"
                            />
                          ) : null}
                        </View>
                      )
                    })}
                  </View>
                ))}
              </View>
            )}
          </Section>

          <Section
            action={canWrite ? <Button disabled={pending} icon="plus" label={t('expenseGroups.addPerson')} onPress={() => setAdding(true)} size="sm" variant="ghost" /> : undefined}
            title={t('expenseGroups.detail.people')}
            variant="open"
          >
            <List>
              {members.map((member, index) => (
                <ListRow
                  density="comfortable"
                  key={member.expenseGroupMemberKey}
                  meta={[member.isYou ? t('expenseGroups.you') : member.isHouseholdMember ? t('expenseGroups.householdMember') : t('expenseGroups.outsideHousehold'), member.email]}
                  moreAccessibilityLabel={t('household.actions.menuFor', { name: member.name })}
                  onMorePress={canWrite ? () => { if (!pending) setPerson({ kind: 'menu', member }) } : undefined}
                  separated={index > 0}
                  title={member.name}
                />
              ))}
            </List>
          </Section>

          <Section title={t('expenseGroups.detail.sharedExpenses')} variant="open">
            {state.expensesFailed ? (
              <Text tone="muted" variant="meta">{t('expenseGroups.detail.sectionError')}</Text>
            ) : !state.expenses ? (
              <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('expenseGroups.loading')}</Text>
            ) : state.expenses.length === 0 ? (
              <View style={styles.stack}>
                <Text tone="muted" variant="meta">{t('expenseGroups.detail.noExpenses')}</Text>
                {canShare ? <Button disabled={pending} icon="plus" label={t('expenseGroups.addExpense.action')} onPress={share} size="sm" style={styles.hug} variant="outline" /> : null}
              </View>
            ) : (
              <List>
                {state.expenses.map((expense, index) => {
                  const title = expense.transaction.merchantName?.trim() || expense.transaction.description?.trim() || t('transactions.unnamed')
                  const paidBy = t('expenseGroups.detail.paidBy', { name: plainName(expense.paidByMemberKey) })
                  const category = categories?.get(expense.categoryKey ?? 0)
                  return (
                    <ListRow
                      density="comfortable"
                      figure={<Amount currency={expense.currencyCode} locale={locale} size="amountBase" value={expense.transaction.settlementAmount} />}
                      key={expense.expenseGroupExpenseKey}
                      leading={(
                        <View style={styles.dated}>
                          {expense.transaction.transactionDate ? <DateBlock date={transactionDisplayDate(expense.transaction.transactionDate)} /> : null}
                          {category ? <EntityMark icon={{ name: category.icon, bgColor: category.bgColor, textColor: category.textColor }} /> : <EntityMark glyph="tag" />}
                        </View>
                      )}
                      meta={[
                        [paidBy, expense.transaction.accountName].filter(Boolean).join(', '),
                      ]}
                      separated={index > 0}
                      title={title}
                    >
                      {/* Not a meta line: those are cut to one line, and each share has to be readable. */}
                      <Text style={styles.shares} tone="muted" variant="label">
                        {expense.shares.map((share) => `${plainName(share.expenseGroupMemberKey)} ${money(Math.abs(share.amount), expense.currencyCode)}`).join(', ')}
                      </Text>
                    </ListRow>
                  )
                })}
              </List>
            )}
          </Section>

          <Section title={t('expenseGroups.detail.settlements')} variant="open">
            {state.settlementsFailed ? (
              <Text tone="muted" variant="meta">{t('expenseGroups.detail.sectionError')}</Text>
            ) : !state.settlements ? (
              <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('expenseGroups.loading')}</Text>
            ) : state.settlements.length === 0 ? (
              <Text tone="muted" variant="meta">{t('expenseGroups.detail.noSettlements')}</Text>
            ) : (
              <List>
                {state.settlements.map((settlement, index) => {
                  const appliedAmount = settlement.appliedAmount ?? settlement.amount
                  const adjusted = appliedAmount !== settlement.amount
                  const recorded = adjusted ? t('expenseGroups.detail.recordedSettlement', { amount: money(settlement.amount, settlement.currencyCode) }) : null
                  return (
                    <ListRow
                      badge={settlement.isLinked ? <Badge label={t('expenseGroups.detail.linked')} tone="outline" /> : undefined}
                      density="comfortable"
                      figure={<Amount currency={settlement.currencyCode} locale={locale} size="amountBase" value={appliedAmount} />}
                      key={settlement.expenseGroupSettlementKey}
                      leading={<DateBlock date={transactionDisplayDate(`${settlement.settledOn}T00:00:00.000Z`)} />}
                      meta={[recorded, settlement.notes]}
                      separated={index > 0}
                      title={t(adjusted ? 'expenseGroups.detail.adjustedSettlement' : 'expenseGroups.detail.paid', { from: plainName(settlement.fromMemberKey), to: plainName(settlement.toMemberKey) })}
                    >
                      {canWrite ? (
                        <Button disabled={pending} label={t('expenseGroups.detail.deleteSettlement')} onPress={() => confirmDeleteSettlement(settlement)} size="sm" style={styles.rowAction} variant="ghost" />
                      ) : null}
                    </ListRow>
                  )
                })}
              </List>
            )}
          </Section>

        </View>
      </ScrollView>

      {settling ? (
        <RecordSettlementScreen balanceCurrencies={balanceCurrencies} currencies={currencyChoices} group={group} locale={locale} onClose={() => setSettling(null)} prefill={settling.prefill} />
      ) : null}
      {sharing ? <AddGroupExpenseScreen group={group} locale={locale} onClose={() => setSharing(false)} /> : null}
      {editing ? (
        <ExpenseGroupEditSheet
          currencies={currencyChoices}
          group={group}
          onClose={() => setEditing(false)}
          onSave={(payload) => update.mutateAsync({ groupId: group.expenseGroupKey, ...payload })}
          visible
        />
      ) : null}
      <Sheet closeLabel={t('common.close')} onClose={() => setMenuOpen(false)} title={group.name} visible={menuOpen}>
        <View style={styles.stack}>
          <Button
            icon="archive"
            label={t(group.archived ? 'expenseGroups.detail.unarchive' : 'expenseGroups.detail.archive')}
            onPress={() => { setMenuOpen(false); setArchived(!group.archived) }}
            variant="secondary"
          />
          <Button icon="trash" label={t('expenseGroups.detail.delete')} onPress={() => { setMenuOpen(false); confirmDelete() }} variant="destructive-quiet" />
          <Text tone="muted" variant="meta">{t('expenseGroups.detail.deleteHelper')}</Text>
        </View>
      </Sheet>
      {person?.kind === 'menu' ? (
        <OptionSheet
          mode="menu"
          onClose={() => setPerson((current) => (current?.kind === 'menu' ? null : current))}
          onSelect={(action) => (action === 'edit' ? setPerson({ kind: 'edit', member: person.member }) : person.member.isYou ? confirmLeave(person.member) : confirmRemoveMember(person.member))}
          options={[
            { value: 'edit' as const, label: t('expenseGroups.detail.editPerson') },
            { value: 'remove' as const, label: t(person.member.isYou ? 'expenseGroups.detail.leave' : 'expenseGroups.detail.remove'), destructive: true },
          ]}
          title={person.member.name}
          visible
        />
      ) : null}
      {person?.kind === 'edit' ? (
        <ExpenseGroupPersonSheet
          onClose={() => setPerson(null)}
          onSave={(payload) => updateMember.mutateAsync({ groupId: group.expenseGroupKey, memberId: person.member.expenseGroupMemberKey, person: payload })}
          person={person.member}
        />
      ) : null}
      <AddPersonSheet
        candidates={candidates}
        onAdd={(member) => addMember.mutateAsync({ groupId: group.expenseGroupKey, member }).then(() => undefined)}
        isSaved={(member) => saved.member(group.expenseGroupKey, member)}
        onClose={() => setAdding(false)}
        visible={adding}
      />
    </SafeAreaView>
  )
}

/** "Add person": someone of the household, as themselves, or anyone else by name. */
function AddPersonSheet({ visible, candidates, onAdd, isSaved, onClose }: Readonly<{
  visible: boolean
  candidates: readonly Readonly<{ appuserKey: number; name: string }>[]
  onAdd: (member: ReturnType<typeof freezePerson>) => Promise<void>
  /** Whether this person is in the group now, read from the server. */
  isSaved: (member: ReturnType<typeof freezePerson>) => Promise<boolean>
  onClose: () => void
}>) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const saveCheck = useSaveCheck()
  const blocked = pending || saveCheck.blocksSave
  // A save for someone of the household sends nothing of what is typed here.
  const [sentTyped, setSentTyped] = useState(false)
  const typed = name !== '' || email !== ''
  // Household members added while something typed kept this open; the group's own list may still be on its way.
  const [added, setAdded] = useState<typeof candidates>([])
  const unsent = useChangedSinceSent([name, email], sentTyped && maybeSaved(saveCheck))
  const leave = () => { setName(''); setEmail(''); setError(null); setAdded([]); onClose() }
  const close = useDiscardOnClose({
    dirty: typed && unsent,
    busy: pending,
    onClose: leave,
  })
  const add = async (member: () => ReturnType<typeof freezePerson>, candidate?: (typeof candidates)[number]) => {
    let payload: ReturnType<typeof freezePerson>
    try {
      payload = member()
    } catch {
      setError(t('expenseGroups.create.emailInvalid'))
      return
    }
    setSentTyped(!candidate)
    setPending(true)
    setError(null)
    try {
      await saveCheck.watch(() => onAdd(payload), () => isSaved(payload))
      setPending(false)
      if (candidate && typed) setAdded([...added, candidate])
      else leave()
    } catch (caught) {
      setPending(false)
      if (!mayHaveBeenSaved(caught)) setError(t(`expenseGroups.errors.${classifyGroupFailure(caught)}`))
    }
  }
  const offered = candidates.filter(({ appuserKey }) => !added.some((person) => person.appuserKey === appuserKey))
  return (
    <Sheet
      closeLabel={t('common.close')}
      footer={<Button disabled={blocked || name.trim() === ''} label={t('expenseGroups.addPerson')} loading={pending} onPress={() => void add(() => freezePerson({ name, email }))} />}
      onClose={() => void close()}
      title={t('expenseGroups.addPerson')}
      visible={visible}
    >
      <View style={styles.stack}>
        <SaveCheckNotice saveCheck={saveCheck} />
        {added.length > 0 ? <Text accessibilityRole="alert" variant="meta">{t('expenseGroups.personAdded', { name: added.at(-1)?.name })}</Text> : null}
        {offered.length > 0 ? (
          <View style={styles.stack}>
            <Text variant="metaStrong">{t('expenseGroups.create.household')}</Text>
            {offered.map((candidate) => (
              <Button
                disabled={blocked}
                icon="plus"
                key={candidate.appuserKey}
                label={candidate.name}
                onPress={() => void add(() => freezeHouseholdPerson(candidate.appuserKey), candidate)}
                size="sm"
                style={styles.hug}
                variant="secondary"
              />
            ))}
            <Text variant="metaStrong">{t('expenseGroups.create.people')}</Text>
          </View>
        ) : null}
        <FormGroup>
          <FormTextRow editable={!pending} label={t('expenseGroups.create.personName')} maxLength={MEMBER_NAME_MAX} onChangeText={setName} value={name} />
          <FormTextRow autoCapitalize="none" autoCorrect={false} editable={!pending} keyboardType="email-address" label={t('expenseGroups.create.personEmail')} onChangeText={setEmail} value={email} />
        </FormGroup>
        <Text tone="muted" variant="label">{t('expenseGroups.create.peopleHint')}</Text>
        {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  header: { gap: themeTokens.spacing[4] },
  actions: { flexDirection: 'row', marginRight: -11 },
  mainActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[3] },
  standing: { flexDirection: 'row', alignItems: 'baseline', gap: themeTokens.spacing[2] },
  dated: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  stack: { gap: themeTokens.spacing[3] },
  paymentLine: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], minHeight: themeTokens.touchTarget.minimum },
  // A quiet button's words line up with the row's own.
  rowAction: { alignSelf: 'flex-start', marginLeft: -themeTokens.spacing[3] },
  shares: { marginTop: 2 },
  hug: { alignSelf: 'flex-start' },
})
