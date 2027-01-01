import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Button } from '@/components/ui/button'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormRowNote, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Text as UiText } from '@/components/ui/text'
import { useStaysAllowed } from '@/features/household/use-form-write-access'
import { useUnansweredFields } from '@/lib/api/use-unanswered-fields'
import { formatNumberInput, parseNumberInput } from '@/lib/formatters/decimal-input'
import { confirmAlert, useAndroidBack, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { canWriteAccount } from './account-access'
import { initialOwnershipState, ownershipDiffers, ownershipRequest, type AccountOwnershipWrite, type OwnershipState } from './account-ownership-contract'
import { AccountOwnershipSection, type AccountOwnershipViewState } from './account-ownership-section'
import {
  buildAccountSharesWrite,
  everyoneHasTheMost,
  initialShareChoices,
  shareChoicesDiffer,
  type AccountSharesWrite,
  type ShareChoice,
  type ShareChoices,
} from './account-sharing-contract'
import { AccountSharingPlaceholder, AccountSharingSection, type AccountSharingViewState } from './account-sharing-section'
import {
  accountUpdateWriteSchema,
  creditCardWriteSchema,
  type AccountAccess,
  type AccountUpdateWrite,
  type CreditCardSettingsDto,
  type CreditCardWrite,
} from './accounts-contract'
import { LoadingState } from './screen-states'
import { classifyAccountDeleteFailure, type AccountDeleteFailure } from './use-account-delete-mutation'
import { classifyAccountWriteFailure, type AccountWriteFailure } from './use-account-metadata-mutation'
import { classifyAccountOwnershipFailure, type AccountOwnershipFailure } from './use-account-ownership'
import { classifyAccountSharingFailure, type AccountSharingFailure } from './use-account-shares'

export type AccountEditModel = Readonly<{
  id: number
  name: string
  isPrivate: boolean
  isOwnedByViewer: boolean
  /** Joint: its spending counts as Shared. Absent when the API doesn't say (older servers). */
  isJoint?: boolean
  /** The card's cycle and limit, or null when the account is not a credit card. */
  creditCard?: CreditCardSettingsDto | null
  /** Bank-connected and not a card yet: turning the card on changes the dates of its transactions. */
  cardChangesDates?: boolean
  /** The caller's access. `read`: the account's details can't change; only its sharing shows. */
  myAccess?: AccountAccess
}>

export type AccountEditViewState =
  | { status: 'loading' | 'access-transition' }
  | { status: 'error' | 'invalid-response' | 'not-found' | 'invalid-id' }
  | { status: 'loaded' | 'refresh-error'; model: AccountEditModel; refreshing?: boolean }

type Props = Readonly<{
  state: AccountEditViewState
  /** Something differs from what is saved. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRetry: () => void | Promise<void>
  onSaveAccount: (value: AccountUpdateWrite) => Promise<void>
  /** `cycleChanged`: the closing or due day differs from the saved one. */
  onSaveCreditCard: (value: CreditCardWrite, cycleChanged: boolean) => Promise<void>
  /** Everything there was to save is saved. */
  onSaved: () => void
  onDeleteAccount: () => Promise<void>
  pending: boolean
  creditCardPending: boolean
  deletePending: boolean
  /**
   * Who sees the account (#95). Omitted or `unsupported` (an API from before per-member sharing),
   * the owner keeps the private switch, saved with the name.
   */
  sharing?: AccountSharingViewState
  /** `PUT /v1/account/:id/shares`, with the body the per-member control maps to. */
  onSaveSharing?: (value: AccountSharesWrite) => Promise<void>
  onRetrySharing?: () => void
  sharingPending?: boolean
  /** What part of the account each member owns, in a household of several. */
  ownership?: AccountOwnershipViewState
  /** `PUT /v1/account/:id/ownership`. Absent for someone who can only view the household. */
  onSaveOwnership?: (value: AccountOwnershipWrite) => Promise<void>
  onRetryOwnership?: () => void
  ownershipPending?: boolean
  /** The household has more than one member: only then is "Joint account" offered. */
  multiMember?: boolean
}>


export type CreditCardForm = Readonly<{
  enabled: boolean
  statementCloseDay: string
  paymentDueDay: string
  creditLimit: string
  minimumPaymentPercent: string
}>

const optionalNumber = (value: string, locale: string): null | number => (
  value.trim() === '' ? null : parseNumberInput(value, locale) ?? Number.NaN
)

/**
 * The card settings to send, or null when there is nothing to change. A card cannot be un-marked:
 * there is no endpoint that removes the cycle, so turning the switch off sends nothing.
 */
export function createCreditCardChanges(
  original: CreditCardSettingsDto | null,
  form: CreditCardForm,
  locale = 'en',
): CreditCardWrite | null {
  if (!form.enabled) return null
  const next: CreditCardWrite = {
    statementCloseDay: parseNumberInput(form.statementCloseDay, locale) ?? Number.NaN,
    paymentDueDay: parseNumberInput(form.paymentDueDay, locale) ?? Number.NaN,
    creditLimit: optionalNumber(form.creditLimit, locale),
    minimumPaymentPercent: optionalNumber(form.minimumPaymentPercent, locale),
  }
  if (!original) return next
  const unchanged = original.statementCloseDay === next.statementCloseDay
    && original.paymentDueDay === next.paymentDueDay
    && (original.creditLimit ?? null) === (next.creditLimit ?? null)
    && (original.minimumPaymentPercent ?? null) === (next.minimumPaymentPercent ?? null)
  return unchanged ? null : next
}

export function createAccountMetadataChanges(
  original: Pick<AccountEditModel, 'name' | 'isPrivate' | 'isOwnedByViewer' | 'isJoint'>,
  current: { name: string; isPrivate: boolean; isJoint?: boolean },
  /** A field to send though it is unchanged: an earlier save of it got no answer. */
  resend: (field: keyof AccountUpdateWrite) => boolean = () => false,
): AccountUpdateWrite | null {
  const changes: AccountUpdateWrite = {}
  if (current.name !== original.name || resend('accountName')) changes.accountName = current.name
  if (original.isOwnedByViewer && (current.isPrivate !== original.isPrivate || resend('isPrivate'))) changes.isPrivate = current.isPrivate
  // Owner only, like privacy; an account whose joint state the API didn't send is never changed.
  if (original.isOwnedByViewer && original.isJoint !== undefined && current.isJoint !== undefined && (current.isJoint !== original.isJoint || resend('isJoint'))) changes.isJoint = current.isJoint
  return Object.keys(changes).length > 0 ? changes : null
}

/** "Joint account" is the owner's to set, in a household of more than one, on an API that reports it. */
export const canSetJointAccount = (model: Pick<AccountEditModel, 'isOwnedByViewer' | 'isJoint'>, multiMember: boolean): boolean => (
  model.isOwnedByViewer && multiMember && model.isJoint !== undefined
)

export function AccountEditScreen(props: Props) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (props.state.status === 'access-transition') return null
  if (props.state.status === 'loading') return <LoadingState label={t('accountEdit.loading')} />
  if (props.state.status !== 'loaded' && props.state.status !== 'refresh-error') return <EditFailure status={props.state.status} onBack={props.onBack} onRetry={props.onRetry} palette={palette} />
  return <AccountEditForm key={props.state.model.id} {...props} model={props.state.model} stale={props.state.status === 'refresh-error'} palette={palette} />
}

function AccountEditForm({ model, stale, onDirtyChange, onBack, onRetry, onSaveAccount, onSaveCreditCard, onSaved, onDeleteAccount, pending, creditCardPending, deletePending, sharing = { status: 'unsupported' }, onSaveSharing, onRetrySharing, sharingPending = false, ownership = { status: 'hidden' }, onSaveOwnership, onRetryOwnership, ownershipPending = false, multiMember = false, palette }: Omit<Props, 'state'> & { model: AccountEditModel; stale: boolean; palette: Palette }) {
  const { i18n, t } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  // A member who can only view the account sees its sharing and nothing to change on it. One who could
  // change it when the form opened keeps what they typed: the refused save says why.
  const readOnly = !useStaysAllowed(canWriteAccount(model))
  // An older API has no per-member sharing: the owner's private switch is saved with the name.
  const legacyPrivacy = sharing.status === 'unsupported'
  const shares = sharing.status === 'loaded' ? sharing.shares : null
  const [shareOverrides, setShareOverrides] = useState<ShareChoices>({})
  const [privateOverride, setPrivateOverride] = useState<boolean | null>(null)
  const [sharingFailure, setSharingFailure, sharingTurn] = useRefusal<AccountSharingFailure>()
  const unanswered = useUnansweredFields<keyof AccountUpdateWrite | 'creditCard' | 'ownership' | 'sharing'>()
  const initialChoices = shares ? initialShareChoices(shares) : {}
  const choices: ShareChoices = { ...initialChoices, ...shareOverrides }
  const sharingEditable = Boolean(shares?.canManage && onSaveSharing)
  // A private account stays private, whoever can edit it, until the person shares it with the household.
  // After a save without an answer nobody knows what it is, so it counts as private too.
  const sharedPrivately = privateOverride ?? (unanswered.has('sharing') || (shares?.isPrivate ?? false))
  // With no save of it open, what is back as the list has it is no change, whatever the list says later.
  const changeShare = (appuserKey: number, choice: ShareChoice) => setShareOverrides((current) => {
    const others = Object.fromEntries(Object.entries(current).filter(([key]) => Number(key) !== appuserKey))
    return choice === initialChoices[appuserKey] && !unanswered.has('sharing') ? others : { ...others, [appuserKey]: choice }
  })
  const changePrivate = (value: boolean) => setPrivateOverride(value === shares?.isPrivate && !unanswered.has('sharing') ? null : value)
  const sharingChanged = shares && (shareChoicesDiffer(shares, initialChoices, choices) || (everyoneHasTheMost(shares, choices) && sharedPrivately !== shares.isPrivate))
  const sharingChanges = shares && sharingEditable && (sharingChanged || unanswered.has('sharing'))
    ? buildAccountSharesWrite(shares, choices, sharedPrivately)
    : null
  const split = ownership.status === 'loaded' ? ownership.ownership : null
  const splitEditable = Boolean(split?.canManage && onSaveOwnership)
  const [splitFailure, setSplitFailure, splitTurn] = useRefusal<AccountOwnershipFailure>()
  // The newest split, unless the person changed the one they saw (`seen`).
  const [splitEdit, setSplitEdit] = useState<Readonly<{ seen: OwnershipState; state: OwnershipState }> | null>(null)
  const splitStart = split ? initialOwnershipState(split, locale) : null
  const splitUnanswered = unanswered.has('ownership')
  const splitDiffers = (left: OwnershipState, right: OwnershipState) => ownershipDiffers(split?.members ?? [], left, right)
  const isSplitEdited = splitEdit !== null && (splitUnanswered || splitDiffers(splitEdit.seen, splitEdit.state))
  const splitState = splitEdit && splitStart && (isSplitEdited || !splitDiffers(splitStart, splitEdit.seen)) ? splitEdit.state : splitStart
  const changeSplit = (state: OwnershipState) => setSplitEdit((current) => ({ seen: current && isSplitEdited ? current.seen : splitStart ?? state, state }))
  const splitChanges = split && splitEditable && splitStart && splitState && (splitUnanswered || splitDiffers(splitStart, splitState))
    ? ownershipRequest(split.members, splitState)
    : null
  const [saved, setSaved] = useState(model)
  const [name, setName] = useState(model.name)
  const [isPrivate, setIsPrivate] = useState(model.isPrivate)
  const [isJoint, setIsJoint] = useState(model.isJoint)
  const showJoint = canSetJointAccount(model, multiMember)
  const [cardEnabled, setCardEnabled] = useState(Boolean(model.creditCard))
  const [statementCloseDay, setStatementCloseDay] = useState(String(model.creditCard?.statementCloseDay ?? 1))
  const [paymentDueDay, setPaymentDueDay] = useState(String(model.creditCard?.paymentDueDay ?? 1))
  const [creditLimit, setCreditLimit] = useState(model.creditCard?.creditLimit == null ? '' : formatNumberInput(model.creditCard.creditLimit, locale))
  const [minimumPaymentPercent, setMinimumPaymentPercent] = useState(model.creditCard?.minimumPaymentPercent == null ? '' : formatNumberInput(model.creditCard.minimumPaymentPercent, locale))
  const [failure, setFailure, turn] = useRefusal<AccountWriteFailure>()
  const [deleteFailure, setDeleteFailure, deleteTurn] = useRefusal<AccountDeleteFailure>()
  const changes = readOnly ? null : createAccountMetadataChanges(saved, { name, isPrivate: legacyPrivacy ? isPrivate : saved.isPrivate, isJoint: showJoint ? isJoint : saved.isJoint }, unanswered.has)
  // Null for a card whose last save got no answer, so that it is sent again.
  const savedCard = unanswered.has('creditCard') ? null : saved.creditCard ?? null
  // A card stays one: no save turns it back into a plain account.
  const mayBeCard = Boolean(model.creditCard || saved.creditCard) || unanswered.has('creditCard')
  const cardForm: CreditCardForm = { creditLimit, enabled: cardEnabled, minimumPaymentPercent, paymentDueDay, statementCloseDay }
  const cardChanges = readOnly ? null : createCreditCardChanges(savedCard, cardForm, locale)
  const dirty = changes !== null || cardChanges !== null || sharingChanges !== null || splitChanges !== null
  const locked = pending || creditCardPending || deletePending || sharingPending || ownershipPending
  const saving = pending || creditCardPending || sharingPending || ownershipPending
  const refreshNotice = stale ? (
    <Notice action={<Button disabled={locked} label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />} message={t('accountEdit.stale')} />
  ) : null

  const deleteAccount = async () => {
    if (locked) return
    const confirmed = await confirmAlert({ title: t('accountEdit.deleteConfirmTitle'), message: t('accountEdit.deleteConfirmMessage'), cancel: t('common.cancel'), proceed: t('accountEdit.deleteConfirmAction') })
    if (!confirmed) return
    setDeleteFailure(null)
    try {
      await onDeleteAccount()
    } catch (error) {
      setDeleteFailure(classifyAccountDeleteFailure(error))
    }
  }

  const requestExit = () => { if (!locked) onBack() }
  useReportDirty(dirty, onDirtyChange)
  useAndroidBack(requestExit)

  const saveAccount = async () => {
    if (!dirty || locked) return
    if (changes && !accountUpdateWriteSchema.safeParse(changes).success) { setFailure('invalid'); return }
    if (cardChanges && !creditCardWriteSchema.safeParse(cardChanges).success) { setFailure('invalid'); return }
    setFailure(null)
    setSharingFailure(null)
    setSplitFailure(null)
    if (splitChanges && !splitChanges.ok) { setSplitFailure('invalid'); return }
    const saveCard = async () => {
      if (!cardChanges) return
      const cycleChanged = savedCard?.statementCloseDay !== cardChanges.statementCloseDay
        || savedCard.paymentDueDay !== cardChanges.paymentDueDay
      await unanswered.watch(['creditCard'], () => onSaveCreditCard(cardChanges, cycleChanged))
      setSaved((current) => ({
        ...current,
        creditCard: {
          statementCloseDay: cardChanges.statementCloseDay,
          paymentDueDay: cardChanges.paymentDueDay,
          creditLimit: cardChanges.creditLimit ?? null,
          minimumPaymentPercent: cardChanges.minimumPaymentPercent ?? null,
        },
      }))
    }
    // A card whose last save got no answer may keep failing: the rest is still saved, and it is told
    // at the end. It goes first all the same, as the sharing can take away the right to change it.
    const cardMayFail = unanswered.has('creditCard')
    let cardFailure: AccountWriteFailure | null = null
    try {
      try {
        await saveCard()
      } catch (error) {
        if (!cardMayFail) throw error
        cardFailure = classifyAccountWriteFailure(error)
      }
      if (changes) {
        await unanswered.watch(Object.keys(changes) as (keyof AccountUpdateWrite)[], () => onSaveAccount(changes))
        setSaved((current) => ({
          ...current,
          name: changes.accountName ?? current.name,
          isPrivate: changes.isPrivate ?? current.isPrivate,
          isJoint: changes.isJoint ?? current.isJoint,
        }))
      }
    } catch (error) {
      setFailure(classifyAccountWriteFailure(error))
      return
    }
    if (sharingChanges && onSaveSharing) {
      try {
        await unanswered.watch(['sharing'], () => onSaveSharing(sharingChanges))
        // Stored, and the list shows it: sent again it would undo what someone else changes next.
        setShareOverrides({})
        setPrivateOverride(null)
      } catch (error) {
        setSharingFailure(classifyAccountSharingFailure(error))
        return
      }
    }
    // After the sharing: a part of the account can only be given to those who see it.
    if (splitChanges?.ok && onSaveOwnership) {
      try {
        await unanswered.watch(['ownership'], () => onSaveOwnership(splitChanges.body))
        setSplitEdit(null)
      } catch (error) {
        setSplitFailure(classifyAccountOwnershipFailure(error))
        return
      }
    }
    if (cardFailure) setFailure(cardFailure)
    else onSaved()
  }

  const sharingSection = shares ? (
    <AccountSharingSection
      choices={choices}
      disabled={locked || !sharingEditable}
      onChange={changeShare}
      isOld={sharing.status === 'loaded' && sharing.isOld === true}
      isPrivate={sharedPrivately}
      onPrivateChange={changePrivate}
      shares={shares}
    />
  ) : sharing.status === 'loading' || sharing.status === 'error'
    ? <AccountSharingPlaceholder onRetry={onRetrySharing} status={sharing.status} />
    : null
  const sharingFailureNotice = sharingFailure ? <Notice key={`sharing-${sharingTurn}`} scrollIntoView message={t(`accountEdit.sharing.failures.${sharingFailure}`)} tone="destructive" /> : null
  const ownershipSection = ownership.status === 'hidden' ? null : (
    <AccountOwnershipSection disabled={locked} editable={splitEditable} onChange={changeSplit} onRetry={onRetryOwnership} state={splitState} view={ownership} />
  )
  const splitFailureNotice = splitFailure ? <Notice key={`ownership-${splitTurn}`} scrollIntoView message={t(`accountEdit.ownership.failures.${splitFailure}`)} tone="destructive" /> : null

  if (readOnly) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar
          closeDisabled={locked}
          closeLabel={t('common.close')}
          onClose={requestExit}
          onSave={sharingEditable || splitEditable ? () => void saveAccount() : undefined}
          saveDisabled={!dirty || locked}
          saveLabel={saving ? t('accountEdit.saving') : t('accountEdit.saveDetails')}
          saving={saving}
          title={t('accountEdit.sharing.screenTitle')}
        />
        <FormScrollView contentContainerStyle={styles.content}>
          <View style={styles.page}>
            <Notice message={t('common.accountReadOnly')} testID="account-edit-read-only" />
            {refreshNotice}
            {sharingFailureNotice}
            {splitFailureNotice}
            {sharingSection}
            {ownershipSection}
          </View>
        </FormScrollView>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={locked}
        closeLabel={t('common.close')}
        onClose={requestExit}
        onSave={() => void saveAccount()}
        saveDisabled={!dirty || locked}
        saveLabel={saving ? t('accountEdit.saving') : t('accountEdit.saveDetails')}
        saving={saving}
        title={t('accountEdit.title')}
      />
      <FormScrollView keyboardDismissMode="interactive" contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {refreshNotice}
          {failure ? <Notice key={`save-${turn}`} scrollIntoView message={t(`accountEdit.failures.${failure}`)} tone="destructive" /> : null}
          {deleteFailure ? <Notice key={`delete-${deleteTurn}`} scrollIntoView message={t(`accountEdit.deleteFailures.${deleteFailure}`)} tone="destructive" /> : null}
          {sharingFailureNotice}
          {splitFailureNotice}
          <FormGroup>
            <FormTextRow
              key="name"
              accessibilityHint={t('accountEdit.nameHint')}
              accessibilityLabel={t('accountEdit.name')}
              editable={!locked}
              hint={t('accountEdit.characterCount', { count: name.length, max: 100 })}
              label={t('accountEdit.name')}
              maxLength={100}
              onChangeText={setName}
              value={name}
            />
            {legacyPrivacy && model.isOwnedByViewer ? (
              <FormSwitchRow
                key="privacy"
                accessibilityLabel={t('accountEdit.privacySwitch')}
                disabled={locked}
                hint={t('accountEdit.privacyHelper')}
                label={t('accountEdit.privacyTitle')}
                onValueChange={setIsPrivate}
                value={isPrivate}
              />
            ) : null}
            {showJoint ? (
              <FormSwitchRow
                key="joint"
                accessibilityLabel={t('memberAttribution.jointTitle')}
                disabled={locked}
                hint={t('memberAttribution.jointHelper')}
                label={t('memberAttribution.jointTitle')}
                onValueChange={setIsJoint}
                testID="account-joint-switch"
                value={isJoint === true}
              />
            ) : null}
          </FormGroup>
          {sharingSection}
          {ownershipSection}
          <FormGroup>
            <View key="credit-card">
              <FormSwitchRow
                accessibilityHint={t('accountEdit.creditCardHelper')}
                accessibilityLabel={t('accountEdit.creditCardTitle')}
                disabled={locked || mayBeCard}
                hint={t('accountEdit.creditCardHelper')}
                label={t('accountEdit.creditCardTitle')}
                onValueChange={setCardEnabled}
                value={cardEnabled}
              />
              {cardEnabled && model.cardChangesDates && !model.creditCard ? <FormRowNote live>{t('accountEdit.creditCardDates')}</FormRowNote> : null}
            </View>
            {cardEnabled ? (
              <>
                <FormTextRow
                  key="close-day"
                  accessibilityLabel={t('accountEdit.statementCloseDay')}
                  editable={!locked}
                  keyboardType="number-pad"
                  label={t('accountEdit.statementCloseDay')}
                  maxLength={2}
                  onChangeText={setStatementCloseDay}
                  value={statementCloseDay}
                />
                <FormTextRow
                  key="due-day"
                  accessibilityLabel={t('accountEdit.paymentDueDay')}
                  editable={!locked}
                  keyboardType="number-pad"
                  label={t('accountEdit.paymentDueDay')}
                  maxLength={2}
                  onChangeText={setPaymentDueDay}
                  value={paymentDueDay}
                />
                <FormTextRow
                  key="limit"
                  accessibilityLabel={t('accountEdit.creditLimit')}
                  editable={!locked}
                  keyboardType="decimal-pad"
                  label={t('accountEdit.creditLimit')}
                  onChangeText={setCreditLimit}
                  placeholder={t('accountEdit.optional')}
                  value={creditLimit}
                />
                <FormTextRow
                  key="minimum"
                  accessibilityLabel={t('accountEdit.minimumPaymentPercent')}
                  editable={!locked}
                  keyboardType="decimal-pad"
                  label={t('accountEdit.minimumPaymentPercent')}
                  onChangeText={setMinimumPaymentPercent}
                  placeholder={t('accountEdit.optional')}
                  value={minimumPaymentPercent}
                />
              </>
            ) : null}
          </FormGroup>
          <View style={styles.danger}>
            <Button disabled={locked} icon="trash" label={deletePending ? t('accountEdit.deleting') : t('accountEdit.deleteAccount')} loading={deletePending} onPress={() => void deleteAccount()} variant="destructive-quiet" />
            <UiText tone="muted" variant="meta">{t('accountEdit.dangerHelper')}</UiText>
          </View>
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

function EditFailure({ status, onBack, onRetry, palette }: { status: Exclude<AccountEditViewState['status'], 'loaded' | 'refresh-error' | 'loading' | 'access-transition'>; onBack: () => void; onRetry: () => void | Promise<void>; palette: Palette }) {
  const { t } = useTranslation()
  const canRetry = status !== 'invalid-id'
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('accountEdit.back')} onClose={onBack} />
      <View style={styles.center}>
        <UiText accessibilityRole="header" variant="heading">{t(`accountEdit.states.${status}Title`)}</UiText>
        <UiText tone="muted" variant="body">{t(`accountEdit.states.${status}Message`)}</UiText>
        {canRetry ? <View style={styles.retry}><Button label={t('common.retry')} onPress={onRetry} /></View> : null}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  center: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  retry: { alignItems: 'flex-start' },
  danger: { marginTop: themeTokens.spacing[6], gap: themeTokens.spacing[1] },
})
