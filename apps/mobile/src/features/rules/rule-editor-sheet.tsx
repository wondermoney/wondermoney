import type { TFunction } from 'i18next'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View, type ViewInstance } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormSelectRow, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { SaveCheckNotice } from '@/components/ui/save-check-notice'
import { useMessageInView } from '@/components/ui/scroll-into-view'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useDebouncedValue } from '@/features/markets/use-debounced-value'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { maybeSaved, useSaveCheck } from '@/lib/api/use-save-check'
import { useChangedSinceOpening, useChangedSinceSent, useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { RulePreviewPanel } from './rule-preview-panel'
import { RuleListFailure } from './rule-list-failure'
import { RuleValuesRow } from './rule-values-row'
import {
  MAX_RULE_CONDITIONS,
  MAX_RULE_LIST_VALUES,
  MAX_RULE_TAGS,
  RULE_NAME_MAX_LENGTH,
  RULE_TEXT_MAX_LENGTH,
  ruleChanges,
  UNCATEGORIZED,
  type RuleDraft,
  type RuleDto,
} from './rules-contract'
import {
  ACTION_TYPES,
  changeConditionField,
  CONDITION_FIELDS,
  createActionDraft,
  createConditionDraft,
  emptyRuleForm,
  formToRuleInput,
  isListField,
  isRuleEditable,
  operatorsFor,
  ruleEditorDraft,
  ruleNotFound,
  ruleToEditorForm,
  type ActionType,
  type RuleActionDraft,
  type RuleConditionDraft,
  type RuleEditorForm,
  type RuleFormProblems,
  type RuleNotFound,
  type RuleRowProblem,
} from './rules-view-model'
import { PENDING_NAME, useRuleLookups, useRuleOptions } from './use-rule-lookups'
import { useCreateRule, useRulePreview, useUpdateRule } from './use-rules'

/** How long the editor waits after the last edit before asking for a new preview. */
const PREVIEW_DEBOUNCE_MS = 400

const EMPTY_PROBLEMS: RuleFormProblems = { conditions: {}, actions: {}, duplicateActions: false }

/**
 * Create or edit one rule, as web's `RuleEditorDialog`: every condition and action, how the rules
 * after it are handled, and a live preview of what the unsaved rule would match and change.
 *
 * A rule with a part this build does not know is never opened here (`RulesScreen` says where to
 * edit it instead); the read-only branch is the guard for a caller that tries anyway.
 */
export function RuleEditorSheet({
  visible,
  rule,
  seed,
  onClose,
  onSaved,
}: {
  visible: boolean
  /** The rule being edited, or null when creating. */
  rule: RuleDto | null
  /** The pre-filled form for a rule created from a transaction or a suggestion; null for an empty one. */
  seed: RuleEditorForm | null
  onClose: () => void
  onSaved: (rule: RuleDto) => void
}) {
  const { t } = useTranslation()
  const [dirty, setDirty] = useState(false)
  const close = useDiscardOnClose({ dirty, onClose })
  return (
    <Sheet
      closeLabel={t('common.close')}
      onClose={() => void close()}
      title={rule ? t('rules.editor.editTitle') : t('rules.editor.createTitle')}
      visible={visible}
    >
      {visible ? (
        <RuleEditorBody
          key={rule ? `rule-${rule.ruleKey}` : seed ? 'seed' : 'new'}
          onClose={onClose}
          onDirtyChange={setDirty}
          onSaved={onSaved}
          rule={rule}
          seed={seed}
        />
      ) : null}
    </Sheet>
  )
}

function RuleEditorBody({
  rule,
  seed,
  onClose,
  onDirtyChange,
  onSaved,
}: {
  rule: RuleDto | null
  seed: RuleEditorForm | null
  onClose: () => void
  onDirtyChange: (dirty: boolean) => void
  onSaved: (rule: RuleDto) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [form, setForm] = useState<RuleEditorForm>(() => (rule ? ruleToEditorForm(rule, locale) : null) ?? seed ?? emptyRuleForm())
  const [problems, setProblems] = useState<RuleFormProblems>(EMPTY_PROBLEMS)
  /** How often Save was refused or not answered: each time its message scrolls into view, with Save, which comes right after it. */
  const [refusals, setRefusals] = useState(0)
  const answer = useMessageInView<ViewInstance>(refusals === 0 ? null : 'refused', refusals)
  /** The last save that failed: what to do about it, and whether something it names was not found. */
  const [saveFailure, setSaveFailure] = useState<Readonly<{ advice: string | null; notFound: boolean }> | null>(null)
  /**
   * What the last preview or save did not find, and in which draft. It stays until its own row
   * changes or a preview answers for another draft.
   */
  const [notFound, setNotFound] = useState<(RuleNotFound & Readonly<{ draftKey: string | null }>) | null>(null)
  const create = useCreateRule()
  const update = useUpdateRule()
  const saveCheck = useSaveCheck()
  const lookups = useRuleLookups()
  const options = useRuleOptions()
  const pending = create.isPending || update.isPending
  const readOnly = rule !== null && !isRuleEditable(rule)
  // A rule being saved can be left to it, and one that may already be saved has nothing to lose until it is changed again.
  const content = [formContent(form)]
  const changed = useChangedSinceOpening(content)
  const unsent = useChangedSinceSent(content, maybeSaved(saveCheck))
  useReportDirty(changed && unsent && !pending, onDirtyChange)

  // Serialized so an unchanged rule is the same query, whatever re-rendered it.
  const draftKey = useMemo(() => {
    const draft = ruleEditorDraft(form, locale)
    return draft ? JSON.stringify(draft) : null
  }, [form, locale])
  const debouncedKey = useDebouncedValue(draftKey, PREVIEW_DEBOUNCE_MS)
  const debouncedDraft = useMemo(() => (debouncedKey ? JSON.parse(debouncedKey) as RuleDraft : null), [debouncedKey])
  const preview = useRulePreview(readOnly ? null : debouncedDraft)

  const checkingDraft = draftKey !== debouncedKey || preview.isPlaceholderData
  const previewNotFound = draftKey && !checkingDraft ? ruleNotFound(preview.error, form) : null
  const forgetNotFound = () => {
    setNotFound(null)
    if (saveFailure?.notFound) setSaveFailure(null)
  }
  const previewFoundAll = !checkingDraft && !preview.isFetching && preview.isSuccess
  if (draftKey && notFound?.draftKey !== draftKey) {
    if (previewNotFound) setNotFound({ ...previewNotFound, draftKey })
    else if (notFound && previewFoundAll) forgetNotFound()
  }

  const patch = (next: Partial<RuleEditorForm>) => setForm((current) => ({ ...current, ...next }))
  // Editing a row clears its own error, so the message goes when the value does.
  const clearProblem = (kind: 'conditions' | 'actions', id: string) => setProblems((current) => {
    if (!(id in current[kind])) return current
    const rows = { ...current[kind] }
    delete rows[id]
    return { ...current, [kind]: rows }
  })
  const usedTypes = form.actions.map((action) => action.type)
  const nextActionType = ACTION_TYPES.find((type) => !usedTypes.includes(type))
  const notFoundIn = (id: string) => (notFound?.rowId === id ? notFound.problem : undefined)
  const changeCondition = (id: string, next: RuleConditionDraft) => { clearProblem('conditions', id); if (notFound?.rowId === id) forgetNotFound(); patch({ conditions: form.conditions.map((row) => (row.id === id ? next : row)) }) }
  const removeCondition = (id: string) => { if (notFound?.rowId === id) forgetNotFound(); patch({ conditions: form.conditions.filter((row) => row.id !== id) }) }
  const changeAction = (id: string, next: RuleActionDraft) => { clearProblem('actions', id); if (notFound?.rowId === id) forgetNotFound(); patch({ actions: form.actions.map((row) => (row.id === id ? next : row)) }) }
  const removeAction = (id: string) => { if (notFound?.rowId === id) forgetNotFound(); patch({ actions: form.actions.filter((row) => row.id !== id) }) }

  const hasProblems = problems.name !== undefined || Object.keys(problems.conditions).length > 0 || Object.keys(problems.actions).length > 0

  const saving = useRef(false)
  const submit = async () => {
    if (saving.current || saveCheck.blocksSave) return
    const conversion = formToRuleInput(form, locale)
    if (!conversion.ok) {
      setProblems(conversion.problems)
      setRefusals((count) => count + 1)
      return
    }
    setProblems(EMPTY_PROBLEMS)
    setSaveFailure(null)
    saving.current = true
    try {
      if (!rule) {
        onSaved(await saveCheck.watch(() => create.mutateAsync(conversion.input), () => create.isSaved(conversion.input)))
        return
      }
      const changes = ruleChanges(rule, conversion.input)
      onSaved(Object.keys(changes).length > 0 ? await update.mutateAsync({ ruleId: rule.ruleKey, changes }) : rule)
    } catch (error) {
      setRefusals((count) => count + 1)
      if (!rule && mayHaveBeenSaved(error)) return
      const missing = ruleNotFound(error, form)
      if (missing) setNotFound({ ...missing, draftKey })
      const refusal = error instanceof ApiError ? error : null
      setSaveFailure({
        advice: missing
          ? problemMessage(t, missing.problem)
          : refusal?.code === 'household-read-only'
          ? t('common.householdReadOnly')
          : refusal?.code === 'demo-forbidden'
          ? t('rules.demoWriteBlocked')
          : refusal?.serverCode === 'rule_limit_reached' && refusal.max
            ? t('rules.editor.limitReached', { max: refusal.max })
            : rule && refusal?.serverCode === 'not_found'
              ? t('rules.editor.ruleDeleted')
              : null,
        notFound: missing !== null,
      })
    } finally {
      saving.current = false
    }
  }

  if (readOnly) {
    return (
      <View style={styles.form}>
        <Notice message={t('rules.readOnlyMessage')} title={t('rules.readOnlyTitle')} />
        <Button label={t('common.close')} onPress={onClose} variant="secondary" />
      </View>
    )
  }

  return (
    <View style={styles.form}>
      <Text tone="muted" variant="meta">{t('rules.editor.description')}</Text>

      <FormGroup>
        <FormTextRow
          accessibilityLabel={t('rules.editor.name')}
          autoCapitalize="sentences"
          editable={!pending}
          error={problems.name ? t('rules.editor.nameRequired') : null}
          label={t('rules.editor.name')}
          maxLength={RULE_NAME_MAX_LENGTH}
          onChangeText={(name) => { setProblems(({ name: _named, ...rest }) => rest); patch({ name }) }}
          placeholder={t('rules.editor.namePlaceholder')}
          testID="rule-editor-name"
          value={form.name}
        />
      </FormGroup>

      {form.conditions.length > 1 ? (
        <View style={styles.block}>
          <Text variant="metaStrong">{t('rules.editor.match')}</Text>
          <SegmentedControl
            accessibilityLabel={t('rules.editor.match')}
            fill
            onChange={(match) => patch({ match })}
            options={[
              { value: 'all', label: t('rules.editor.matchAll') },
              { value: 'any', label: t('rules.editor.matchAny') },
            ]}
            value={form.match}
          />
        </View>
      ) : null}

      <View style={styles.block}>
        <Text accessibilityRole="header" variant="bodyStrong">{t('rules.editor.conditions')}</Text>
        {form.conditions.map((condition, index) => (
          <ConditionEditor
            canRemove={form.conditions.length > 1}
            condition={condition}
            disabled={pending}
            index={index}
            key={condition.id}
            onChange={(next) => changeCondition(condition.id, next)}
            onRemove={() => removeCondition(condition.id)}
            options={options}
            problem={problems.conditions[condition.id] ?? notFoundIn(condition.id)}
          />
        ))}
        {form.conditions.length < MAX_RULE_CONDITIONS ? (
          <Button
            disabled={pending}
            icon="plus"
            label={t('rules.editor.addCondition')}
            onPress={() => patch({ conditions: [...form.conditions, createConditionDraft()] })}
            size="sm"
            variant="ghost"
          />
        ) : <Text tone="muted" variant="meta">{t('rules.editor.conditionsLimit', { max: MAX_RULE_CONDITIONS })}</Text>}
      </View>

      <View style={styles.block}>
        <Text accessibilityRole="header" variant="bodyStrong">{t('rules.editor.actions')}</Text>
        {form.actions.map((action, index) => (
          <ActionEditor
            action={action}
            canRemove={form.actions.length > 1}
            disabled={pending}
            index={index}
            key={action.id}
            onChange={(next) => changeAction(action.id, next)}
            onRemove={() => removeAction(action.id)}
            options={options}
            problem={problems.actions[action.id] ?? notFoundIn(action.id)}
            types={ACTION_TYPES.filter((type) => type === action.type || !usedTypes.includes(type))}
          />
        ))}
        {nextActionType ? (
          <Button
            disabled={pending}
            icon="plus"
            label={t('rules.editor.addAction')}
            onPress={() => patch({ actions: [...form.actions, createActionDraft(nextActionType)] })}
            size="sm"
            variant="ghost"
          />
        ) : null}
      </View>

      <FormGroup>
        <FormSwitchRow
          accessibilityHint={t('rules.editor.stopProcessingHint')}
          disabled={pending}
          hint={t('rules.editor.stopProcessingHint')}
          label={t('rules.editor.stopProcessing')}
          onValueChange={(stopProcessing) => patch({ stopProcessing })}
          testID="rule-editor-stop"
          value={form.stopProcessing}
        />
        <FormSwitchRow
          disabled={pending}
          label={t('rules.editor.active')}
          onValueChange={(active) => patch({ active })}
          testID="rule-editor-active"
          value={form.active}
        />
      </FormGroup>

      <RulePreviewPanel
        checking={checkingDraft || (preview.isFetching && !preview.data)}
        data={preview.data}
        failed={preview.isError}
        incomplete={draftKey === null}
        locale={locale}
        lookups={lookups}
        notFound={previewNotFound ? problemMessage(t, previewNotFound.problem) : null}
      />

      <View ref={answer} style={styles.answer}>
        {problems.duplicateActions ? <Notice key={`duplicate-${refusals}`} message={t('rules.editor.duplicateActions')} tone="destructive" /> : null}
        {hasProblems ? <Notice key={`fields-${refusals}`} message={t('rules.editor.checkFields')} tone="destructive" /> : null}
        {saveFailure ? (
          <Notice
            key={`save-${refusals}`}
            message={[t('rules.editor.saveFailed'), saveFailure.advice].filter(Boolean).join(' ')}
            tone="destructive"
          />
        ) : null}
        <SaveCheckNotice saveCheck={saveCheck} />
        <Button
          block
          disabled={pending || saveCheck.blocksSave}
          label={pending ? t('rules.editor.saving') : t('rules.editor.save')}
          onPress={() => void submit()}
          testID="rule-editor-save"
        />
      </View>
    </View>
  )
}

/** What the form says, without the ids its rows have only on screen. */
const formContent = (form: RuleEditorForm) => JSON.stringify(form, (key, value: unknown) => (key === 'id' ? undefined : value))

type EditorProblem = RuleRowProblem | RuleNotFound['problem']

function problemMessage(t: TFunction, problem: EditorProblem | undefined): string | null {
  if (problem === 'tooManyValues') return t('rules.editor.tooManyValues', { max: MAX_RULE_LIST_VALUES })
  if (problem === 'tooManyTags') return t('rules.editor.tooManyValues', { max: MAX_RULE_TAGS })
  return problem ? t(`rules.editor.${problem}`) : null
}

type RowEditorProps<Draft> = Readonly<{
  index: number
  problem?: EditorProblem
  options: ReturnType<typeof useRuleOptions>
  canRemove: boolean
  disabled: boolean
  onChange: (next: Draft) => void
  onRemove: () => void
}>

function ConditionEditor({ condition, index, problem, options, canRemove, disabled, onChange, onRemove }: RowEditorProps<RuleConditionDraft> & Readonly<{ condition: RuleConditionDraft }>) {
  const { t } = useTranslation()
  const position = index + 1
  const { field } = condition
  const operators = operatorsFor(field)
  const error = problemMessage(t, problem)
  const valueLabel = t('rules.editor.valueFor', { index: position })
  return (
    <View style={styles.condition}>
      <FormGroup>
        <FormSelectRow
          disabled={disabled}
          label={t('rules.editor.fieldFor', { index: position })}
          onChange={(next) => onChange(changeConditionField(condition, next))}
          options={CONDITION_FIELDS.map((value) => ({ label: t(`rules.fields.${value}`), value }))}
          placeholder={t('rules.editor.choose')}
          value={field}
        />
        {operators.length > 1 ? (
          <FormSelectRow
            disabled={disabled}
            label={t('rules.editor.operatorFor', { index: position })}
            onChange={(operator) => onChange({ ...condition, operator })}
            options={operators.map((operator) => ({ label: t(`rules.operators.${operator}`), value: operator }))}
            placeholder={t('rules.editor.choose')}
            value={condition.operator}
          />
        ) : null}
        {field === 'description' ? (
          <FormSelectRow
            disabled={disabled}
            label={t('rules.editor.sourceFor', { index: position })}
            onChange={(source) => onChange({ ...condition, source })}
            options={[
              { label: t('rules.editor.sourceCleaned'), value: 'cleaned' },
              { label: t('rules.editor.sourceRaw'), value: 'raw' },
            ]}
            placeholder={t('rules.editor.choose')}
            value={condition.source}
          />
        ) : null}
        {field === 'direction' ? (
          <FormSelectRow
            disabled={disabled}
            label={valueLabel}
            onChange={(value) => onChange({ ...condition, value })}
            options={[
              { label: t('rules.summary.directionOut'), value: 'out' },
              { label: t('rules.summary.directionIn'), value: 'in' },
            ]}
            placeholder={t('rules.editor.choose')}
            value={condition.value}
          />
        ) : isListField(field) ? (
          <RuleValuesRow
            disabled={disabled}
            error={error}
            field={field}
            label={valueLabel}
            list={options[field]}
            onChange={(values) => onChange({ ...condition, values })}
            selected={condition.values}
            title={t(`rules.fields.${field}`)}
            withheld={field === 'account' ? options.readOnlyAccounts : undefined}
          />
        ) : field === 'amount' && condition.operator === 'between' ? (
          <FormTextRow
            accessibilityLabel={`${valueLabel}, ${t('rules.editor.min')}`}
            editable={!disabled}
            error={error}
            keyboardType="decimal-pad"
            label={t('rules.editor.min')}
            onChangeText={(min) => onChange({ ...condition, min })}
            value={condition.min}
          />
        ) : (
          <FormTextRow
            accessibilityLabel={valueLabel}
            autoCapitalize="none"
            editable={!disabled}
            error={error}
            keyboardType={field === 'amount' ? 'decimal-pad' : 'default'}
            label={valueLabel}
            maxLength={field === 'amount' ? undefined : RULE_TEXT_MAX_LENGTH}
            onChangeText={(value) => onChange({ ...condition, value })}
            testID={`rule-editor-value-${position}`}
            value={condition.value}
          />
        )}
        {field === 'amount' && condition.operator === 'between' ? (
          <FormTextRow
            accessibilityLabel={`${valueLabel}, ${t('rules.editor.max')}`}
            editable={!disabled}
            keyboardType="decimal-pad"
            label={t('rules.editor.max')}
            onChangeText={(max) => onChange({ ...condition, max })}
            value={condition.max}
          />
        ) : null}
      </FormGroup>
      {canRemove ? <RemoveRow disabled={disabled} label={t('rules.editor.removeCondition', { index: position })} onPress={onRemove} /> : null}
    </View>
  )
}

function RemoveRow({ disabled, label, onPress }: { disabled: boolean; label: string; onPress: () => void }) {
  return <Button disabled={disabled} icon="trash" label={label} onPress={onPress} size="sm" variant="ghost" />
}

function ActionEditor({ action, index, problem, options, types, canRemove, disabled, onChange, onRemove }: RowEditorProps<RuleActionDraft> & Readonly<{
  action: RuleActionDraft
  /** Its own type and those no other action has: each kind can appear once. */
  types: readonly ActionType[]
}>) {
  const { t } = useTranslation()
  const position = index + 1
  const error = problemMessage(t, problem)
  const { category } = options
  // The category was deleted: say so where its name would be, instead of asking as if none was chosen.
  const categoryGone = category.loaded && action.categoryId !== '' && !category.options.some((option) => option.value === action.categoryId)
  return (
    <View style={styles.condition}>
      <FormGroup>
        <FormSelectRow
          disabled={disabled}
          label={t('rules.editor.actionFor', { index: position })}
          onChange={(type) => onChange({ ...action, type })}
          options={types.map((type) => ({ label: t(`rules.actions.${type}`), value: type }))}
          placeholder={t('rules.editor.choose')}
          value={action.type}
        />
        {action.type === 'set_category' ? (
          <FormSelectRow
            disabled={disabled}
            error={error}
            label={t('rules.editor.category')}
            onChange={(categoryId) => onChange({ ...action, categoryId })}
            options={category.options.filter((option) => option.value !== UNCATEGORIZED)}
            placeholder={categoryGone ? t('rules.summary.unknown') : action.categoryId !== '' && !category.loaded ? PENDING_NAME : t('rules.editor.choose')}
            value={action.categoryId || null}
          />
        ) : null}
        {action.type === 'set_merchant' ? (
          <FormTextRow
            accessibilityLabel={t('rules.editor.merchant')}
            autoCapitalize="words"
            editable={!disabled}
            error={error}
            hint={action.merchantId !== null && !action.merchant.trim() ? t('rules.editor.savedMerchant') : null}
            label={t('rules.editor.merchant')}
            maxLength={RULE_TEXT_MAX_LENGTH}
            onChangeText={(merchant) => onChange({ ...action, merchant })}
            placeholder={t('rules.editor.merchantPlaceholder')}
            value={action.merchant}
          />
        ) : null}
        {action.type === 'set_description' || action.type === 'set_notes' ? (
          <FormTextRow
            editable={!disabled}
            error={error}
            hint={action.type === 'set_notes' ? t('rules.editor.notesHint') : null}
            label={t(action.type === 'set_notes' ? 'rules.editor.notes' : 'rules.editor.newDescription')}
            maxLength={RULE_TEXT_MAX_LENGTH}
            multiline
            onChangeText={(value) => onChange({ ...action, value })}
            value={action.value}
          />
        ) : null}
        {action.type === 'add_tags' ? (
          <RuleValuesRow
            disabled={disabled}
            emptyHint={t('rules.editor.noTags')}
            error={error}
            field="tags"
            label={t('rules.editor.tags')}
            list={options.tags}
            onChange={(tagIds) => onChange({ ...action, tagIds: tagIds.map(Number) })}
            selected={action.tagIds.map(String)}
            title={t('rules.editor.tags')}
          />
        ) : null}
      </FormGroup>
      {action.type === 'set_category' && category.onRetry ? <RuleListFailure onRetry={category.onRetry} /> : null}
      {canRemove ? <RemoveRow disabled={disabled} label={t('rules.editor.removeAction', { index: position })} onPress={onRemove} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  form: { gap: themeTokens.spacing[4], paddingBottom: themeTokens.spacing[4] },
  answer: { gap: themeTokens.spacing[4] },
  block: { gap: themeTokens.spacing[2] },
  condition: { gap: themeTokens.spacing[1] },
})
