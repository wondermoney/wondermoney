import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { FormNotice } from '@/features/transactions/form-field'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { selfStyles } from './self-screen-parts'
import type { ProfileNamePayload } from './profile-update-contract'
import type { ProfileUpdateFailure } from './use-update-profile'

export type ProfileEditScreenProps = {
  initialFirstName: string
  initialLastName: string
  pending: boolean
  failure: ProfileUpdateFailure | null
  /** Something differs from what the form opened with. */
  onDirtyChange?: (dirty: boolean) => void
  onCancel: () => void
  onSubmit: (payload: ProfileNamePayload) => void | Promise<void>
}

export function ProfileEditScreen({
  initialFirstName,
  initialLastName,
  pending,
  failure,
  onDirtyChange,
  onCancel,
  onSubmit,
}: ProfileEditScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [firstNameDraft, setFirstName] = useState<string | null>(null)
  const [lastNameDraft, setLastName] = useState<string | null>(null)
  const firstName = firstNameDraft ?? initialFirstName
  const lastName = lastNameDraft ?? initialLastName
  useReportDirty(firstName !== initialFirstName || lastName !== initialLastName, onDirtyChange)

  const trimmedFirst = firstName.trim()
  const trimmedLast = lastName.trim()
  const blank = !trimmedFirst

  const payload: ProfileNamePayload = {
    ...(trimmedFirst && trimmedFirst !== initialFirstName.trim() ? { firstName: trimmedFirst } : {}),
    ...(trimmedLast !== initialLastName.trim() ? { lastName: trimmedLast || null } : {}),
  }
  const changed = !blank && (payload.firstName !== undefined || payload.lastName !== undefined)
  const submit = () => {
    if (pending || !changed) return
    void onSubmit(payload)
  }

  return (
    <SafeAreaView style={[selfStyles.safeArea, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('common.close')}
        onClose={onCancel}
        onSave={submit}
        saveDisabled={!changed || pending}
        saveLabel={pending ? t('profileEdit.saving') : t('profileEdit.save')}
        saving={pending}
        title={t('profileEdit.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <Text tone="muted" variant="meta">{t('profileEdit.helper')}</Text>
          <FormGroup>
            <FormTextRow
              key="first"
              accessibilityLabel={t('profileEdit.firstName')}
              autoCapitalize="words"
              editable={!pending}
              error={blank ? t('profileEdit.validation') : null}
              label={t('profileEdit.firstName')}
              maxLength={100}
              onChangeText={setFirstName}
              placeholder={t('profileEdit.firstNamePlaceholder')}
              value={firstName}
            />
            <FormTextRow
              key="last"
              accessibilityLabel={t('profileEdit.lastName')}
              autoCapitalize="words"
              editable={!pending}
              label={t('profileEdit.lastName')}
              maxLength={100}
              onChangeText={setLastName}
              placeholder={t('profileEdit.lastNamePlaceholder')}
              value={lastName}
            />
          </FormGroup>
          {failure ? <FormNotice tone="destructive">{t(`profileEdit.errors.${failure}`)}</FormNotice> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
})
