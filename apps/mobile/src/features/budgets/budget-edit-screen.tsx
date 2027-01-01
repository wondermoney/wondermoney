import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Text } from '@/components/ui/text'
import { useUnansweredFields } from '@/lib/api/use-unanswered-fields'
import { confirmAlert, useAndroidBack, useReportDirty } from '@/lib/navigation/discard-guard'
import { usePalette } from '@/theme/use-palette'

import { budgetMetadataWriteSchema, type BudgetMetadataWrite } from './budgets-contract'
import { classifyBudgetDeleteFailure, type BudgetDeleteFailure } from './use-budget-delete-mutation'
import { classifyBudgetWriteFailure, type BudgetWriteFailure } from './use-budget-metadata-mutation'
import { themeTokens, type Palette } from '@/theme/tokens'

export type BudgetEditModel = Readonly<{
  id: number
  name: string
  description: string | null
  /** Null when the server has no rollover: the setting is then not shown or sent. */
  rolloverCarriesOverspend: boolean | null
  /** The day the budget's months start on; null when the server has no such setting, which is then not shown or sent. */
  periodStartDay: number | null
  /**
   * Whether it is the household budget that counts goals; null when there is nothing to choose (a personal
   * budget, the only household one, or a server without the setting), which is then not shown or sent.
   */
  countsGoals: boolean | null
}>

/** A budget month starts on a day every month has: 1 (the calendar month) to 28. */
const PERIOD_START_DAYS = Array.from({ length: 28 }, (_, index) => index + 1)

export type BudgetEditViewState =
  | { status: 'loading' | 'access-transition' }
  | { status: 'error' | 'invalid-response' | 'not-found' | 'invalid-route' }
  | { status: 'loaded' | 'refresh-error'; model: BudgetEditModel; refreshing?: boolean }

type Props = Readonly<{
  state: BudgetEditViewState
  /** Something differs from what is saved. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRetry: () => void | Promise<void>
  /** Saves and closes the form. A rejection keeps it open and is shown here. */
  onSaveMetadata: (value: BudgetMetadataWrite) => Promise<void>
  onDeleteBudget?: () => Promise<void>
  deletePending?: boolean
  pending: boolean
}>


export function BudgetEditScreen(props: Props) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (props.state.status === 'access-transition') return null
  if (props.state.status === 'loading') return <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}><FormBar closeLabel={t('common.close')} onClose={props.onBack} title={t('budgetEdit.title')} /><View accessibilityRole="progressbar" accessibilityLabel={t('budgetEdit.loading')} style={styles.center}><Text tone="muted" variant="meta">{t('budgetEdit.loading')}</Text></View></SafeAreaView>
  if (props.state.status !== 'loaded' && props.state.status !== 'refresh-error') return <EditFailure status={props.state.status} onBack={props.onBack} onRetry={props.onRetry} palette={palette} />
  return <BudgetEditForm key={props.state.model.id} {...props} model={props.state.model} stale={props.state.status === 'refresh-error'} refreshing={props.state.refreshing} palette={palette} />
}

function BudgetEditForm({ model, stale, refreshing, onDirtyChange, onBack, onRetry, onSaveMetadata, onDeleteBudget, deletePending = false, pending, palette }: Omit<Props, 'state'> & { model: BudgetEditModel; stale: boolean; refreshing?: boolean; palette: Palette }) {
  const { t } = useTranslation()
  // What the form opened with. A change made elsewhere meanwhile isn't this person's to send.
  const [opened] = useState(model)
  const [name, setName] = useState(model.name)
  const [description, setDescription] = useState(model.description ?? '')
  const [carryOverspend, setCarryOverspend] = useState(model.rolloverCarriesOverspend)
  const [startDay, setStartDay] = useState(model.periodStartDay)
  const [countGoals, setCountGoals] = useState(model.countsGoals)
  const [failure, setFailure, turn] = useRefusal<BudgetWriteFailure>()
  const [deleteFailure, setDeleteFailure, deleteTurn] = useRefusal<BudgetDeleteFailure>()
  const unanswered = useUnansweredFields<keyof BudgetMetadataWrite>()
  const nameChanged = name.trim() !== opened.name.trim() || unanswered.has('name')
  const descriptionChanged = description !== (opened.description ?? '') || unanswered.has('description')
  const startDayChanged = startDay !== opened.periodStartDay || unanswered.has('periodStartDay')
  const carryChanged = carryOverspend !== opened.rolloverCarriesOverspend || unanswered.has('rolloverCarriesOverspend')
  const countGoalsChanged = countGoals !== opened.countsGoals || unanswered.has('countsGoals')
  const dirty = nameChanged || descriptionChanged || startDayChanged || carryChanged || countGoalsChanged
  const locked = pending || deletePending

  const deleteBudget = async () => {
    if (!onDeleteBudget || locked) return
    const confirmed = await confirmAlert({ title: t('budgetEdit.deleteConfirmTitle'), message: t('budgetEdit.deleteConfirmMessage'), cancel: t('common.cancel'), proceed: t('budgetEdit.deleteConfirmAction') })
    if (!confirmed) return
    setDeleteFailure(null)
    try {
      await onDeleteBudget()
    } catch (error) {
      setDeleteFailure(classifyBudgetDeleteFailure(error))
    }
  }

  const requestExit = () => { if (!locked) onBack() }
  useReportDirty(dirty, onDirtyChange)
  useAndroidBack(requestExit)

  const saveMetadata = async () => {
    if (!dirty || pending) return
    // Only a changed setting is sent, or one whose last save got no answer, so a rename stays a rename.
    const candidate = {
      ...(nameChanged ? { name: name.trim() } : {}),
      ...(descriptionChanged ? { description } : {}),
      ...(startDay !== null && startDayChanged ? { periodStartDay: startDay } : {}),
      ...(carryOverspend !== null && carryChanged ? { rolloverCarriesOverspend: carryOverspend } : {}),
      ...(countGoals !== null && countGoalsChanged ? { countsGoals: countGoals } : {}),
    }
    if (!budgetMetadataWriteSchema.safeParse(candidate).success) { setFailure('invalid'); return }
    setFailure(null)
    try {
      await unanswered.watch(Object.keys(candidate) as (keyof BudgetMetadataWrite)[], () => onSaveMetadata(candidate))
    } catch (error) {
      setFailure(classifyBudgetWriteFailure(error))
    }
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={locked}
        closeLabel={t('common.close')}
        onClose={requestExit}
        onSave={() => void saveMetadata()}
        saveDisabled={!dirty || locked}
        saveLabel={pending ? t('budgetEdit.saving') : t('budgetEdit.saveDetails')}
        saving={pending}
        title={t('budgetEdit.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {stale ? (
            <Notice action={<Button disabled={locked} label={t('common.retry')} loading={refreshing} onPress={onRetry} size="sm" variant="outline" />} message={t('budgetEdit.stale')} />
          ) : null}
          {failure ? <Notice key={`save-${turn}`} scrollIntoView message={t(`budgetEdit.failures.${failure}`)} tone="destructive" /> : null}
          {deleteFailure ? <Notice key={`delete-${deleteTurn}`} scrollIntoView message={t(`budgetEdit.deleteFailures.${deleteFailure}`)} tone="destructive" /> : null}
          <FormGroup>
            <FormTextRow
              key="name"
              accessibilityHint={t('budgetEdit.nameHint')}
              accessibilityLabel={t('budgetEdit.name')}
              editable={!locked}
              hint={t('budgetEdit.characterCount', { count: name.length, max: 100 })}
              label={t('budgetEdit.name')}
              maxLength={100}
              onChangeText={setName}
              value={name}
            />
            <FormTextRow
              key="description"
              accessibilityHint={t('budgetEdit.descriptionHint')}
              accessibilityLabel={t('budgetEdit.description')}
              editable={!locked}
              hint={t('budgetEdit.characterCount', { count: description.length, max: 500 })}
              label={t('budgetEdit.description')}
              maxLength={500}
              multiline
              onChangeText={setDescription}
              placeholder={t('transactionCreate.optional')}
              value={description}
            />
          </FormGroup>
          {startDay !== null ? (
            <FormGroup>
              <FormSelectRow
                key="period-start-day"
                disabled={locked}
                hint={t('budgetEdit.periodStartDayHint')}
                label={t('budgetEdit.periodStartDay')}
                onChange={setStartDay}
                options={PERIOD_START_DAYS.map((day) => ({ value: day, label: t('budgetEdit.periodStartDayOption', { day }) }))}
                placeholder={t('budgetEdit.periodStartDayOption', { day: 1 })}
                testID="budget-period-start-day"
                value={startDay}
              />
            </FormGroup>
          ) : null}
          {carryOverspend !== null ? (
            <FormGroup>
              <FormSwitchRow
                key="carry-overspend"
                disabled={locked}
                hint={t('budgetEdit.carryOverspendHint')}
                label={t('budgetEdit.carryOverspend')}
                onValueChange={setCarryOverspend}
                testID="budget-carry-overspend"
                value={carryOverspend}
              />
            </FormGroup>
          ) : null}
          {countGoals !== null ? (
            <FormGroup>
              <FormSwitchRow
                key="count-goals"
                disabled={locked}
                hint={t('budgetEdit.countGoalsHint')}
                label={t('budgetEdit.countGoals')}
                onValueChange={setCountGoals}
                testID="budget-count-goals"
                value={countGoals}
              />
            </FormGroup>
          ) : null}
          {onDeleteBudget ? (
            <View style={styles.danger}>
              <Button disabled={locked} icon="trash" label={deletePending ? t('budgetEdit.deleting') : t('budgetEdit.deleteBudget')} loading={deletePending} onPress={() => void deleteBudget()} variant="destructive-quiet" />
              <Text tone="muted" variant="meta">{t('budgetEdit.dangerHelper')}</Text>
            </View>
          ) : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

function EditFailure({ status, onBack, onRetry, palette }: { status: Exclude<BudgetEditViewState['status'], 'loaded' | 'refresh-error' | 'loading' | 'access-transition'>; onBack: () => void; onRetry: () => void | Promise<void>; palette: Palette }) {
  const { t } = useTranslation()
  const canRetry = status !== 'invalid-route'
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('budgetEdit.back')} onClose={onBack} />
      <View style={styles.center}>
        <Text accessibilityRole="header" variant="heading">{t(`budgetEdit.states.${status}Title`)}</Text>
        <Text tone="muted" variant="body">{t(`budgetEdit.states.${status}Message`)}</Text>
        {canRetry ? <View style={styles.retry}><Button label={t('common.retry')} onPress={onRetry} /></View> : null}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  center: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  retry: { alignItems: 'flex-start' },
  danger: { marginTop: themeTokens.spacing[6], gap: themeTokens.spacing[1] },
})
