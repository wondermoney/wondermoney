import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { formatNumberInput, parseAmountInput } from '@/lib/formatters/decimal-input'
import { themeTokens } from '@/theme/tokens'

import type { TransactionTemplateDirection, TransactionTemplateDto, TransactionTemplateInput } from './templates-contract'

type TemplateEditorSheetProps = {
  visible: boolean
  template: TransactionTemplateDto | null
  /** The currency of the template's account; `null` when it names none, so none is known. */
  currency: string | null
  pending: boolean
  onClose: () => void
  onSave: (input: TransactionTemplateInput) => Promise<void> | void
  onDelete?: () => Promise<void> | void
}

/** Edit a template in a sheet, resetting its draft when the template or visibility changes. */
export function TemplateEditorSheet(props: TemplateEditorSheetProps) {
  return <TemplateEditorForm key={`${props.template?.transactionTemplateKey ?? 'new'}-${props.visible}`} {...props} />
}

function TemplateEditorForm({ visible, template, currency, pending, onClose, onSave, onDelete }: TemplateEditorSheetProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [name, setName] = useState(template?.name ?? '')
  const [direction, setDirection] = useState<TransactionTemplateDirection>(template?.direction ?? 'out')
  const [amount, setAmount] = useState(template?.amount != null ? formatNumberInput(template.amount, locale) : '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [notes, setNotes] = useState(template?.notes ?? '')
  const [nameError, setNameError] = useState<string | null>(null)
  const [amountError, setAmountError] = useState<string | null>(null)
  const [writeFailed, setWriteFailed] = useState(false)
  const writing = useRef(false)
  const [saving, setSaving] = useState(false)
  const busy = pending || saving

  const write = async (operation: () => Promise<void> | void) => {
    if (pending || writing.current) return
    writing.current = true
    setSaving(true)
    setWriteFailed(false)
    try {
      await operation()
    } catch {
      setWriteFailed(true)
    } finally {
      writing.current = false
      setSaving(false)
    }
  }

  const submit = async () => {
    const trimmedName = name.trim()
    const parsed = parseAmountInput(amount, locale, currency)
    const parsedAmount = parsed === null ? null : Number(parsed)
    const nextNameError = trimmedName ? null : t('transactionTemplates.nameRequired')
    const nextAmountError = amount.trim() !== '' && (
      parsedAmount === null || parsedAmount <= 0 || parsedAmount >= 1e14 || Number(parsedAmount.toFixed(4)) !== parsedAmount
    )
      ? t('transactionTemplates.amountInvalid')
      : null
    setNameError(nextNameError)
    setAmountError(nextAmountError)
    if (nextNameError || nextAmountError) return
    await write(() => onSave({
      name: trimmedName,
      direction,
      amount: parsedAmount,
      description: description.trim() || null,
      notes: notes.trim() || null,
    }))
  }

  return (
    <Sheet
      closeLabel={t('common.close')}
      onClose={() => { if (!pending && !writing.current) onClose() }}
      title={template ? t('transactionTemplates.editTitle') : t('transactionTemplates.newTitle')}
      visible={visible}
    >
      <View style={styles.form}>
        <FormGroup>
          <FormTextRow
            accessibilityLabel={t('transactionTemplates.name')}
            editable={!busy}
            error={nameError}
            label={t('transactionTemplates.name')}
            maxLength={120}
            onChangeText={setName}
            placeholder={t('transactionTemplates.namePlaceholder')}
            value={name}
          />
          <FormTextRow
            accessibilityLabel={t('transactionTemplates.amount')}
            editable={!busy}
            error={amountError}
            keyboardType="decimal-pad"
            label={t('transactionTemplates.amount')}
            onChangeText={setAmount}
            placeholder={t('transactionTemplates.optional')}
            value={amount}
          />
          <FormTextRow
            accessibilityLabel={t('transactionTemplates.description')}
            editable={!busy}
            label={t('transactionTemplates.description')}
            maxLength={500}
            onChangeText={setDescription}
            placeholder={t('transactionTemplates.optional')}
            value={description}
          />
          <FormTextRow
            accessibilityLabel={t('transactionTemplates.notes')}
            editable={!busy}
            label={t('transactionTemplates.notes')}
            maxLength={1000}
            multiline
            onChangeText={setNotes}
            placeholder={t('transactionTemplates.optional')}
            value={notes}
          />
        </FormGroup>
        <View style={styles.direction}>
          <Text tone="muted" variant="meta">{t('transactionTemplates.direction')}</Text>
          <SegmentedControl
            accessibilityLabel={t('transactionTemplates.direction')}
            fill
            onChange={(value) => { if (!pending && !writing.current) setDirection(value) }}
            options={[
              { value: 'out', label: t('transactionTemplates.directionOut') },
              { value: 'in', label: t('transactionTemplates.directionIn') },
            ]}
            value={direction}
          />
        </View>
        <Button
          disabled={busy}
          label={busy ? t('transactionTemplates.saving') : t('transactionTemplates.save')}
          onPress={() => void submit()}
        />
        {writeFailed ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('transactionTemplates.writeError')}</Text> : null}
        {template && onDelete ? (
          <Button
            disabled={busy}
            label={t('transactionTemplates.delete')}
            onPress={() => void write(onDelete)}
            variant="secondary"
          />
        ) : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  form: { gap: themeTokens.spacing[4], paddingBottom: themeTokens.spacing[4] },
  direction: { gap: themeTokens.spacing[2] },
})
