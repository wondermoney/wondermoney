import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useChangedSinceOpening, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { type ExpenseGroupMemberDto, freezeUpdatePerson, MEMBER_NAME_MAX, type UpdatePersonPayload } from './expense-groups-contract'
import { classifyGroupFailure } from './expense-groups-view-model'

type Props = Readonly<{
  person: ExpenseGroupMemberDto
  /** Resolves once the API has saved the change; a refusal rejects with the API's error. */
  onSave: (payload: UpdatePersonPayload) => Promise<unknown>
  onClose: () => void
}>

/**
 * "Edit person": their name in the group, and for someone outside the household the email kept for
 * reference. Only what changed is sent, and nothing when nothing did. A refusal stays in the
 * sheet with the draft. Mounted only while open, so each opening starts from the person as they are.
 */
export function ExpenseGroupPersonSheet({ person, onSave, onClose }: Props) {
  const { t } = useTranslation()
  const [initial] = useState(person)
  const [name, setName] = useState(initial.name)
  const [email, setEmail] = useState(initial.email ?? '')
  const [touched, setTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [emailInvalid, setEmailInvalid] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameMissing = name.trim() === ''

  const close = useDiscardOnClose({ dirty: useChangedSinceOpening([name, email]), busy: pending, onClose })
  const save = async () => {
    setTouched(true)
    if (nameMissing || pending) return
    let payload: UpdatePersonPayload | null
    try {
      payload = freezeUpdatePerson(initial, { name, email })
    } catch {
      // The name is there and its length is capped by the field: only the email can be refused.
      setEmailInvalid(true)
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
      footer={<Button disabled={pending} label={t('common.save')} loading={pending} onPress={() => void save()} testID="expense-group-person-save" />}
      onClose={() => void close()}
      title={t('expenseGroups.detail.editPerson')}
      visible
    >
      <View style={styles.stack}>
        <FormGroup>
          <FormTextRow
            editable={!pending}
            error={touched && nameMissing ? t('expenseGroups.detail.personNameRequired') : null}
            label={t('expenseGroups.create.personName')}
            maxLength={MEMBER_NAME_MAX}
            onChangeText={setName}
            value={name}
          />
          {initial.isHouseholdMember ? null : (
            <FormTextRow
              autoCapitalize="none"
              autoCorrect={false}
              editable={!pending}
              error={emailInvalid ? t('expenseGroups.create.emailInvalid') : null}
              hint={t('expenseGroups.detail.personEmailHint')}
              keyboardType="email-address"
              label={t('expenseGroups.create.personEmail')}
              onChangeText={(value) => { setEmail(value); setEmailInvalid(false) }}
              value={email}
            />
          )}
        </FormGroup>
        {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  stack: { gap: themeTokens.spacing[3] },
})
