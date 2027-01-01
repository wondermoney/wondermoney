import { looksLikePem } from '@wondermoney/shared/enable-banking'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { SettingsField, SettingsInput, SettingsNotice } from '@/features/more/settings-ui'
import { normalizeTotpCode } from '@/lib/auth/mfa-code'
import { useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import type { PickedKeyFile } from './enable-banking-setup-device'
import {
  type EnableBankingSetupFailure,
  enableBankingSetupFailureMessageKey,
  extractApplicationId,
  isPrivateKeyPem,
} from './enable-banking-setup-view-model'

export type BankKeyOwnKey = Readonly<{
  saving: boolean
  failure: EnableBankingSetupFailure | null
  onPickFile: () => Promise<PickedKeyFile>
  /** The form was left: what the last attempt answered goes with it. */
  onClose: () => void
  onSave: (applicationId: string, privateKeyPem: string, totpCode: string | undefined) => void
}>

/**
 * The form for a key Enable Banking made itself ("Generate in the browser"): the `.pem` file it
 * downloaded, chosen from the phone or pasted, and its application ID. Enable Banking names the
 * file after that ID, so choosing it fills in both. The key is held only in this form's own state
 * and goes with it: it is never logged, stored on the phone or shown once saved.
 */
export function BankKeyOwnKeyForm({ ownKey, initialApplicationId, askForCode, onBack, onDirtyChange, onSignInAgain }: {
  ownKey: BankKeyOwnKey
  /** What was already entered on the application-ID step. */
  initialApplicationId: string
  askForCode: boolean
  onBack: () => void
  /** Whether anything was entered. Only that leaves this form, never what it was. */
  onDirtyChange?: (dirty: boolean) => void
  onSignInAgain: () => void
}) {
  const { t } = useTranslation()
  const { failure, saving } = ownKey
  const [applicationId, setApplicationId] = useState(initialApplicationId)
  const [privateKey, setPrivateKey] = useState('')
  const [totpCode, setTotpCode] = useState('')
  // What is wrong before anything is sent; it stands in place of the last answer from the server.
  const [problem, setProblem] = useState<string | null>(null)
  const [edited, setEdited] = useState(false)
  const [picking, setPicking] = useState(false)
  // No copy of the key is kept to compare with: any key here counts.
  const dirty = applicationId !== initialApplicationId || privateKey !== '' || totpCode !== ''
  useReportDirty(dirty, onDirtyChange)
  const back = useDiscardOnClose({ dirty, busy: saving, onClose: onBack })

  const edit = (apply: () => void) => {
    apply()
    setProblem(null)
    setEdited(true)
  }

  const chooseFile = async () => {
    setPicking(true)
    const picked = await ownKey.onPickFile()
    setPicking(false)
    if (picked.status === 'canceled') return
    if (picked.status !== 'picked') {
      setProblem(t('banking.keySetup.ownKey.fileFailed'))
      return
    }
    if (!isPrivateKeyPem(picked.text)) {
      setProblem(t('banking.keySetup.ownKey.invalid'))
      return
    }
    edit(() => {
      setPrivateKey(picked.text)
      const named = extractApplicationId(picked.name)
      if (named) setApplicationId(named)
    })
  }

  const save = () => {
    const id = extractApplicationId(applicationId)
    if (!id) {
      setProblem(t(looksLikePem(applicationId) ? 'banking.keySetup.applicationId.pem' : 'banking.keySetup.applicationId.invalid'))
      return
    }
    if (!isPrivateKeyPem(privateKey)) {
      setProblem(t('banking.keySetup.ownKey.invalid'))
      return
    }
    setProblem(null)
    setEdited(false)
    setApplicationId(id)
    // The code is used once: whatever the answer, the next attempt asks for a fresh one.
    const code = normalizeTotpCode(totpCode)
    setTotpCode('')
    ownKey.onSave(id, privateKey.trim(), code.length > 0 ? code : undefined)
  }

  const refused = failure && !edited && !saving
    ? t(failure.reason === 'application-not-found' ? 'banking.keySetup.ownKey.notFound' : enableBankingSetupFailureMessageKey(failure.reason))
    : null
  const message = problem ?? refused

  return (
    <>
      <Text variant="body">{t('banking.keySetup.ownKey.body')}</Text>
      <Button disabled={saving || picking} icon="file-text" label={t('banking.keySetup.ownKey.chooseFile')} onPress={chooseFile} variant="outline" />
      <SettingsField label={t('banking.keySetup.ownKey.keyLabel')}>
        <SettingsInput
          accessibilityLabel={t('banking.keySetup.ownKey.keyLabel')}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          editable={!saving}
          importantForAutofill="no"
          multiline
          onChangeText={(value) => edit(() => setPrivateKey(value))}
          placeholder="-----BEGIN PRIVATE KEY-----"
          spellCheck={false}
          style={styles.key}
          testID="bank-key-own-key"
          textAlignVertical="top"
          value={privateKey}
        />
      </SettingsField>
      <SettingsField label={t('banking.keySetup.applicationId.label')}>
        <SettingsInput
          accessibilityLabel={t('banking.keySetup.applicationId.label')}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          editable={!saving}
          onChangeText={(value) => edit(() => setApplicationId(value))}
          placeholder={t('banking.keySetup.applicationId.placeholder')}
          spellCheck={false}
          testID="bank-key-own-key-application-id"
          value={applicationId}
        />
      </SettingsField>
      {askForCode ? (
        <SettingsField label={t('banking.keySetup.totpLabel')}>
          <SettingsInput
            accessibilityHint={t('banking.keySetup.totpHint')}
            accessibilityLabel={t('banking.keySetup.totpLabel')}
            autoComplete="one-time-code"
            editable={!saving}
            inputMode="numeric"
            keyboardType="number-pad"
            maxLength={8}
            onChangeText={(value) => edit(() => setTotpCode(value))}
            placeholder="123456"
            textContentType="oneTimeCode"
            value={totpCode}
          />
          <Text tone="muted" variant="label">{t('banking.keySetup.totpHint')}</Text>
        </SettingsField>
      ) : null}
      {message ? (
        <SettingsNotice
          alert
          action={!problem && failure?.reason === 'session-not-fresh' ? (
            <Button label={t('banking.keySetup.signInAgain')} onPress={onSignInAgain} size="sm" variant="outline" />
          ) : undefined}
          message={message}
          tone="destructive"
        />
      ) : null}
      <View style={styles.navigation}>
        <Button disabled={saving} label={t('banking.keySetup.previous')} onPress={() => void back()} variant="outline" />
        <View style={styles.primary}>
          <Button
            block
            disabled={privateKey.trim().length === 0 || applicationId.trim().length === 0}
            label={t('banking.keySetup.ownKey.submit')}
            loading={saving}
            onPress={save}
          />
        </View>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  key: { ...themeTokens.typography.scale.amountSmall, height: 144, paddingVertical: themeTokens.spacing[3] },
  navigation: { flexDirection: 'row', gap: themeTokens.spacing[2], alignItems: 'center' },
  primary: { flex: 1 },
})
