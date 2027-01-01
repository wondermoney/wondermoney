import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn, useSheetPanelStyle } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { accountMark, EntityMark } from '@/components/ui/entity-mark'
import { FormBar } from '@/components/ui/form-bar'
import { signedNumberKeyboard } from '@/components/ui/expression-keyboard'
import { FormGroup, FormRow, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { Icon } from '@/components/ui/icon'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { SheetModal } from '@/components/ui/sheet'
import { Text as UiText } from '@/components/ui/text'
import { FormNotice } from '@/features/transactions/form-field'
import { currencyLabel, currencyOptions } from '@/lib/formatters/currency-name'
import { formatNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

import {
  invalidOfflineAccountFields,
  offlineAccountPayloadSchema,
  parseOpeningBalance,
  type AccountCurrencyDto,
  type AccountFinancialInstitutionDto,
  type OfflineAccountPayload,
} from './offline-account-contract'
import type { OfflineAccountCreateFailure, OfflineAccountUnknownGuard } from './use-create-offline-account'


export type OfflineAccountCreateScreenProps = {
  currencies: readonly AccountCurrencyDto[]
  /** Set while there are no currencies, which a form that opens on an account without an answer can lack. */
  currencyStatus?: 'loading' | 'error'
  institutionStatus?: 'loading' | 'error'
  /** Loads the currencies and the banks again. */
  onRetryOptions?: () => void | Promise<void>
  institutions: readonly AccountFinancialInstitutionDto[]
  pending: boolean
  quickAdd?: boolean
  allowAddTransaction?: boolean
  unknownGuard: OfflineAccountUnknownGuard | null
  /** Something differs from what the form opened with. An account that may already be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onConfirm: (payload: OfflineAccountPayload, next?: 'transaction') => Promise<OfflineAccountCreateFailure | null>
  onCheckAccounts: () => Promise<void>
  /** Reads the accounts after one got no answer: whether one has this name, or a rejection when they can't be read. */
  onReadAccounts: (name: string) => Promise<boolean>
  /** The person saw what was read, and goes on to another account. */
  onCreateAnother: () => void
}

export function OfflineAccountCreateScreen({
  currencies,
  currencyStatus,
  institutionStatus,
  onRetryOptions,
  institutions,
  pending,
  quickAdd = false,
  allowAddTransaction = false,
  unknownGuard,
  onDirtyChange,
  onBack,
  onConfirm,
  onCheckAccounts,
  onReadAccounts,
  onCreateAnother,
}: OfflineAccountCreateScreenProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const initial = unknownGuard?.payload
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const defaultName = quickAdd ? t('offlineAccount.defaultName') : ''
  const defaultCurrencyId = quickAdd ? currencies.find((item) => item.currencyKey === 151)?.currencyKey ?? null : null
  const [name, setName] = useState(initial?.name ?? defaultName)
  const [balance, setBalance] = useState(initial ? formatNumberInput(initial.currentBalance, locale) : '')
  const [currencyId, setCurrencyId] = useState<number | null>(initial?.currencyId ?? defaultCurrencyId)
  const [institutionId, setInstitutionId] = useState<number | null>(initial?.financialInstitutionId ?? null)
  const [reviewed, setReviewed] = useState<OfflineAccountPayload | null>(initial ?? null)
  const [phase, setPhase] = useState<'form' | 'review' | 'unknown'>(initial ? 'unknown' : 'form')
  const [addingTransaction, setAddingTransaction] = useState(false)
  const [failure, setFailure, turn] = useRefusal<OfflineAccountCreateFailure>()
  // After an account without an answer: nothing can be created until the accounts have been read.
  const [accountsRead, setAccountsRead] = useState<'reading' | 'failed' | 'found' | 'none'>('reading')
  const [institutionQuery, setInstitutionQuery] = useState('')
  const [institutionOpen, setInstitutionOpen] = useState(false)
  // The defaults can change under an open form (the account list refreshes), so what it opened with is kept.
  const [opened, setOpened] = useState({ name, currencyId })
  useReportDirty(phase !== 'unknown' && (name !== opened.name || balance !== '' || currencyId !== opened.currencyId || institutionId !== null), onDirtyChange)
  const selectedCurrency = currencies.find((item) => item.currencyKey === (reviewed?.currencyId ?? currencyId))
  const selectedInstitution = institutions.find((item) => item.accountFinancialInstitutionKey === (reviewed?.financialInstitutionId ?? institutionId))

  const availableInstitutions = useMemo(() => institutions.map((item) => ({
    ...item,
    label: item.displayName ?? t('offlineAccount.institutionUnnamed'),
  })), [institutions, t])
  const filteredInstitutions = useMemo(() => {
    const query = institutionQuery.trim().toLocaleLowerCase()
    return query === '' ? availableInstitutions : availableInstitutions.filter((institution) => institution.label.toLocaleLowerCase().includes(query))
  }, [availableInstitutions, institutionQuery])

  // Re-derived on every render (not stored) so a field's error clears the
  // moment it's fixed.
  const shownInvalid = invalidOfflineAccountFields(name, balance, currencyId, currencies, locale, quickAdd)
  // The institution list is a fixed, UI-constrained choice — not covered by
  // invalidOfflineAccountFields — so a stale reference (e.g. from a resumed
  // unknownGuard payload whose institution no longer exists) has nowhere
  // field-level to surface and falls back to the old generic message.
  const institutionExists = institutionId === null || institutions.some((item) => item.accountFinancialInstitutionKey === institutionId)
  const showInstitutionError = !institutionExists

  const stageReview = () => {
    const amount = parseOpeningBalance(balance, locale)
    if (shownInvalid.size > 0 || !institutionExists) return
    const result = offlineAccountPayloadSchema.safeParse({
      name,
      currentBalance: amount,
      currencyId,
      ...(institutionId === null ? {} : { financialInstitutionId: institutionId }),
    })
    if (!result.success) return
    setFailure(null)
    setReviewed(Object.freeze(result.data))
    setPhase('review')
  }

  const confirm = async (addTransaction = false) => {
    if (!reviewed || pending || phase === 'unknown') return
    setFailure(null)
    setAddingTransaction(addTransaction)
    const result = await (addTransaction ? onConfirm(reviewed, 'transaction') : onConfirm(reviewed))
    if (result === 'unknown') {
      setAccountsRead('reading')
      setPhase('unknown')
    }
    setFailure(result)
  }

  const readAccounts = async (name: string) => onReadAccounts(name).then((found) => setAccountsRead(found ? 'found' : 'none'), () => setAccountsRead('failed'))
  useEffect(() => {
    if (phase === 'unknown' && reviewed) void readAccounts(reviewed.name)
    // Once for each account without an answer; after that the person tries again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  // Back to the form with what was typed: the account may not be there, and has to be sent again.
  const createAnother = () => {
    onCreateAnother()
    setOpened({ name: defaultName, currencyId: defaultCurrencyId })
    setReviewed(null)
    setFailure(null)
    setPhase('form')
  }

  const formReady = shownInvalid.size === 0 && institutionExists
  // Errors show for what was entered and is wrong; a field not filled yet only
  // keeps the ✓ disabled.
  const nameError = name.length > 0 && shownInvalid.has('name') ? t('offlineAccount.fieldErrors.name') : null
  const balanceError = balance.trim() !== '' && shownInvalid.has('balance') ? t('offlineAccount.openingBalanceError') : null
  const currencyError = currencyId !== null && currencyStatus === undefined && shownInvalid.has('currency') ? t('offlineAccount.fieldErrors.currency') : null
  const editing = phase === 'form'
  // The lost account turned up just before this one was sent. Looking at the details again comes before sending.
  const arrived = failure === 'arrived'

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={editing ? stageReview : phase === 'review' && !allowAddTransaction && !arrived ? () => void confirm() : undefined}
        saveDisabled={editing ? !formReady || pending : pending}
        next={editing}
        saveLabel={editing ? t('offlineAccount.review') : pending ? t('offlineAccount.creating') : t('offlineAccount.confirm')}
        saving={!editing && pending}
        title={t('offlineAccount.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {editing ? <>
            <UiText tone="muted" variant="meta">{t('offlineAccount.helper')}</UiText>
            <FormGroup>
              <FormTextRow
                key="name"
                accessibilityLabel={t('offlineAccount.name')}
                autoCapitalize="sentences"
                editable={!pending}
                error={nameError}
                label={t('offlineAccount.name')}
                maxLength={100}
                onChangeText={setName}
                placeholder={t('offlineAccount.namePlaceholder')}
                value={name}
              />
              <FormRow
                key="institution"
                disabled={pending || institutionStatus !== undefined}
                error={showInstitutionError ? t('offlineAccount.validation.fields') : null}
                expanded={institutionOpen}
                label={t('offlineAccount.institution')}
                onPress={() => setInstitutionOpen(true)}
                placeholder={t('offlineAccount.none')}
                value={selectedInstitution ? (selectedInstitution.displayName ?? t('offlineAccount.institutionUnnamed')) : null}
                valueLeading={selectedInstitution ? <EntityMark {...accountMark({ logoUrl: selectedInstitution.logoUrl, institutionName: selectedInstitution.displayName, type: null })} size="sm" /> : undefined}
              />
              <FormTextRow
                key="balance"
                accessibilityLabel={t('offlineAccount.balance')}
                editable={!pending}
                error={balanceError}
                hint={t(quickAdd ? 'offlineAccount.openingBalanceHelper' : 'offlineAccount.balanceHelper')}
                {...signedNumberKeyboard}
                label={t('offlineAccount.balance')}
                onChangeText={setBalance}
                placeholder="0"
                value={balance}
              />
              <FormSelectRow
                key="currency"
                disabled={pending || currencyStatus !== undefined}
                error={currencyError}
                label={t('offlineAccount.currency')}
                onChange={(value) => setCurrencyId(value)}
                options={currencyOptions(currencies, locale)}
                placeholder={t('transactionCreate.choose')}
                searchable
                value={currencyId}
              />
            </FormGroup>
            {currencyStatus === 'loading' ? (
              <UiText accessibilityRole="progressbar" tone="muted" variant="meta">{t('offlineAccount.loading')}</UiText>
            ) : currencyStatus === 'error' ? (
              <Notice
                message={t('offlineAccount.optionsError')}
                action={onRetryOptions ? <Button label={t('common.retry')} onPress={onRetryOptions} size="sm" variant="outline" /> : undefined}
              />
            ) : institutionStatus === 'loading' ? (
              <UiText accessibilityRole="progressbar" tone="muted" variant="meta">{t('offlineAccount.institutionsLoading')}</UiText>
            ) : institutionStatus === 'error' ? (
              <Notice
                message={t('offlineAccount.institutionsError')}
                action={onRetryOptions ? <Button label={t('common.retry')} onPress={onRetryOptions} size="sm" variant="outline" /> : undefined}
              />
            ) : null}
            <InstitutionSheet
              institutions={filteredInstitutions}
              onClose={() => setInstitutionOpen(false)}
              onQuery={setInstitutionQuery}
              onSelect={setInstitutionId}
              query={institutionQuery}
              selected={institutionId}
              visible={institutionOpen}
            />
          </> : reviewed ? <>
            <UiText accessibilityRole="header" variant="heading">{t('offlineAccount.reviewTitle')}</UiText>
            <View style={[styles.review, { borderColor: palette.border }]}>
              <ReviewRow label={t('offlineAccount.name')} value={reviewed.name} first />
              <ReviewRow label={t('offlineAccount.balance')} value={formatMoney(reviewed.currentBalance, { locale, currency: selectedCurrency?.code ?? null })} data />
              <ReviewRow label={t('offlineAccount.currency')} value={selectedCurrency ? currencyLabel(selectedCurrency, locale) : t('offlineAccount.unavailable')} />
              <ReviewRow label={t('offlineAccount.institution')} value={selectedInstitution?.displayName ?? (reviewed.financialInstitutionId ? t('offlineAccount.institutionUnnamed') : t('offlineAccount.none'))} />
            </View>
            <View style={styles.context}>
              <UiText variant="bodyStrong">{t('offlineAccount.manualTitle')}</UiText>
              <UiText tone="muted" variant="meta">{t('offlineAccount.manualContext')}</UiText>
              <UiText tone="muted" variant="meta">{t('offlineAccount.conversionContext')}</UiText>
            </View>
            {failure ? <FormNotice key={turn} tone="destructive">{t(`offlineAccount.errors.${failure}`)}</FormNotice> : null}
            {phase === 'unknown' ? <>
              <View style={styles.context}>
                <UiText variant="bodyStrong">{t('offlineAccount.unknownTitle')}</UiText>
                <FormNotice tone="destructive">{t('offlineAccount.unknownMessage')}</FormNotice>
              </View>
              <UiText accessibilityLiveRegion="polite" tone="muted" variant="meta">{t(`offlineAccount.accountsRead.${accountsRead}`)}</UiText>
              <View style={styles.actions}>
                <Button disabled={pending} label={t('offlineAccount.checkAccounts')} onPress={onCheckAccounts} />
                {accountsRead === 'found' || accountsRead === 'none' ? <Button disabled={pending} label={t('offlineAccount.createAnother')} onPress={createAnother} variant="secondary" />
                  : accountsRead === 'failed' ? <Button disabled={pending} label={t('common.retry')} onPress={() => { setAccountsRead('reading'); void readAccounts(reviewed.name) }} variant="secondary" /> : null}
              </View>
            </> : arrived ? <>
              <UiText tone="muted" variant="meta">{t('common.mayHaveTwice')}</UiText>
              <View style={styles.actions}>
                <Button disabled={pending} label={t('offlineAccount.checkAccounts')} onPress={onCheckAccounts} />
                <Button disabled={pending} label={t('offlineAccount.edit')} onPress={() => { setPhase('form'); setFailure(null) }} variant="secondary" />
              </View>
            </> : allowAddTransaction ? (
              <View style={styles.context}>
                <Button block disabled={pending} loading={pending && addingTransaction} label={t('offlineAccount.saveAndAdd')} onPress={() => void confirm(true)} />
                <Button block disabled={pending} loading={pending && !addingTransaction} label={t('offlineAccount.saveOnly')} onPress={() => void confirm()} variant="secondary" />
                <Button block disabled={pending} label={t('offlineAccount.edit')} onPress={() => { setPhase('form'); setFailure(null) }} variant="ghost" />
              </View>
            ) : <View style={styles.actions}>
              <Button disabled={pending} label={t('offlineAccount.edit')} onPress={() => { setPhase('form'); setFailure(null) }} variant="secondary" />
            </View>}
          </> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

function ReviewRow({ label, value, data = false, first = false }: { label: string; value: string; data?: boolean; first?: boolean }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.reviewRow, !first && { borderTopWidth: 1, borderTopColor: palette.border }]}>
      <UiText style={styles.reviewLabel} variant="body">{label}</UiText>
      <UiText style={styles.reviewValue} variant={data ? 'amountBase' : 'body'}>{value}</UiText>
    </View>
  )
}

/** Search narrows to this many before the form asks you to keep typing. */
const INSTITUTION_RESULT_LIMIT = 8

/** Web's institution combobox at phone width: a sheet with a search field and a radio list. */
function InstitutionSheet({ visible, institutions, query, selected, onQuery, onSelect, onClose }: {
  visible: boolean
  institutions: readonly (AccountFinancialInstitutionDto & { label: string })[]
  query: string
  selected: number | null
  onQuery: (value: string) => void
  onSelect: (value: number | null) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const choose = (value: number | null) => { onSelect(value); onClose() }
  const panel = useSheetPanelStyle()
  const options: { value: number | null; label: string }[] = [
    { value: null, label: t('offlineAccount.none') },
    ...institutions.slice(0, INSTITUTION_RESULT_LIMIT).map((item) => ({ value: item.accountFinancialInstitutionKey, label: item.label })),
  ]
  return (
    <SheetModal dismissLabel={t('offlineAccount.institution')} onClose={onClose} visible={visible}>
      <SafeAreaView edges={['bottom']} style={[styles.sheet, panel, { backgroundColor: palette.popover, borderColor: palette.border }, themeTokens.shadow.overlay]}>
        <UiText accessibilityRole="header" variant="section">{t('offlineAccount.institution')}</UiText>
        <TextInput
          accessibilityLabel={t('banking.connect.searchLabel')}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={onQuery}
          placeholder={t('banking.connect.searchLabel')}
          placeholderTextColor={palette.mutedForeground}
          style={[styles.input, { color: palette.foreground, borderColor: palette.input }]}
          value={query}
        />
        <ScrollView accessibilityLabel={t('offlineAccount.institution')} accessibilityRole="radiogroup" keyboardShouldPersistTaps="handled" style={styles.sheetList}>
          {options.map((option, index) => {
            const checked = option.value === selected
            return (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                key={String(option.value)}
                onPress={() => choose(option.value)}
                style={({ pressed }) => [styles.option, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }, pressed && { backgroundColor: palette.muted }]}
              >
                <UiText numberOfLines={1} style={styles.optionText} tone={checked ? 'primary' : 'default'} variant={checked ? 'bodyStrong' : 'body'}>{option.label}</UiText>
                {checked ? <Icon color={palette.primary} name="check" size={16} /> : null}
              </Pressable>
            )
          })}
          {institutions.length === 0 ? <UiText style={styles.sheetNote} tone="muted" variant="meta">{t('banking.connect.noMatches')}</UiText> : null}
          {institutions.length > INSTITUTION_RESULT_LIMIT ? (
            <UiText style={styles.sheetNote} tone="muted" variant="meta">{t('offlineAccount.institutionMore', { count: institutions.length - INSTITUTION_RESULT_LIMIT })}</UiText>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  input: { ...textStyles.input, minHeight: themeTokens.size.control, borderWidth: 1, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[3] },
  sheet: { maxHeight: '80%', borderTopWidth: 1, borderTopLeftRadius: themeTokens.radius.xl, borderTopRightRadius: themeTokens.radius.xl, paddingTop: themeTokens.spacing[4], paddingHorizontal: themeTokens.layout.screenPadding, gap: themeTokens.spacing[3] },
  sheetList: { flexGrow: 0 },
  sheetNote: { paddingVertical: themeTokens.spacing[3] },
  option: { minHeight: themeTokens.touchTarget.minimum + 8, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[3] },
  optionText: { flex: 1 },
  review: { borderWidth: 1, borderRadius: themeTokens.radius.xl },
  reviewRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[4], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  reviewLabel: { flexShrink: 0 },
  reviewValue: { flexShrink: 1, textAlign: 'right' },
  context: { gap: themeTokens.spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
