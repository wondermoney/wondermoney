import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import type { AccountCurrencyDto } from '@/features/accounts/offline-account-contract'
import { useChangedSinceOpening, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { type ExpenseGroupDto, freezeUpdateGroup, GROUP_NAME_MAX, type UpdateGroupPayload } from './expense-groups-contract'
import { classifyGroupFailure, groupCurrencyOptions } from './expense-groups-view-model'

type Props = Readonly<{
  visible: boolean
  group: ExpenseGroupDto
  /** The API's currency list. */
  currencies: readonly AccountCurrencyDto[]
  /** Resolves once the API has saved the change; a refusal rejects with the API's error. */
  onSave: (payload: UpdateGroupPayload) => Promise<unknown>
  onClose: () => void
}>

/**
 * "Edit group": its name and the currency new settlements default to. Only what changed is sent,
 * and nothing when nothing did. A refusal stays in the sheet, in the API's words, with the draft.
 * Mounted only while open, so each opening starts from the group as it is now.
 */
export function ExpenseGroupEditSheet({ visible, group, currencies, onSave, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [initial] = useState(group)
  const [name, setName] = useState(initial.name)
  const [currency, setCurrency] = useState(initial.currencyCode)
  const [touched, setTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameMissing = name.trim() === ''
  const options = groupCurrencyOptions([currency, group.currencyCode], currencies, locale)

  const close = useDiscardOnClose({ dirty: useChangedSinceOpening([name, currency]), busy: pending, onClose })
  const save = async () => {
    setTouched(true)
    if (nameMissing || pending) return
    let payload: UpdateGroupPayload | null
    try {
      payload = freezeUpdateGroup(initial, { name, currencyCode: currency })
    } catch {
      setError(t('expenseGroups.errors.error'))
      return
    }
    if (!payload) {
      onClose()
      return
    }
    setPending(true)
    setError(null)
    try {
      await onSave(payload)
    } catch (caught) {
      setPending(false)
      setError(t(`expenseGroups.errors.${classifyGroupFailure(caught)}`))
      return
    }
    setPending(false)
    onClose()
  }

  return (
    <Sheet
      closeLabel={t('common.close')}
      footer={<Button disabled={pending} label={t('expenseGroups.edit.save')} loading={pending} onPress={() => void save()} testID="expense-group-edit-save" />}
      onClose={() => void close()}
      title={t('expenseGroups.edit.title')}
      visible={visible}
    >
      <View style={styles.stack}>
        <FormGroup>
          <FormTextRow
            editable={!pending}
            error={touched && nameMissing ? t('expenseGroups.create.nameRequired') : null}
            label={t('expenseGroups.create.name')}
            maxLength={GROUP_NAME_MAX}
            onChangeText={setName}
            value={name}
          />
          <FormSelectRow
            disabled={pending}
            hint={t('expenseGroups.edit.currencyHint')}
            label={t('expenseGroups.create.currency')}
            onChange={setCurrency}
            options={options}
            placeholder={t('expenseGroups.create.choose')}
            searchable
            value={currency}
          />
        </FormGroup>
        {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  stack: { gap: themeTokens.spacing[3] },
})
