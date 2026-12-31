import { type Href, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'

import { FormSwitchRow } from '@/components/ui/form-row'
import { Text } from '@/components/ui/text'
import { useAssistantAvailable, useAssistantConsent } from '@/features/assistant/use-assistant-consent'
import { SettingsGroup, SettingsNotice, SettingsSection } from '@/features/more/settings-ui'

import { useAiHidden } from './use-ai-hidden'

/**
 * Settings › Appearance › AI features: the per-user switch that turns every AI
 * feature off, the same choice as web's Settings › Privacy. Stored on the
 * account, so it follows the person to the other client.
 */
export function AiHiddenSection() {
  const { t } = useTranslation()
  const ai = useAiHidden()
  const hasAssistant = useAssistantAvailable()
  const disabled = ai.isLoading || ai.isSaving || ai.isLoadError

  return (
    <SettingsSection
      description={t('settings.ai.description')}
      title={t('settings.ai.heading')}
    >
      <SettingsGroup>
        <FormSwitchRow
          disabled={disabled}
          hint={t('settings.ai.hint')}
          label={t('settings.ai.label')}
          onValueChange={ai.setHidden}
          testID="preferences-ai-hidden"
          value={ai.hidden}
        />
      </SettingsGroup>

      {hasAssistant ? <AssistantSwitch /> : null}

      {ai.isLoadError ? (
        <SettingsNotice alert message={t('settings.ai.loadError')} tone="destructive" />
      ) : null}

      {ai.isSaving ? <Text accessibilityRole="alert" tone="muted" variant="label">{t('settings.ai.saving')}</Text> : null}
      {ai.saveError ? (
        <SettingsNotice alert message={t('settings.ai.saveError')} tone="destructive" />
      ) : null}
    </SettingsSection>
  )
}

/** Turns the assistant off. Turning it on goes through its consent page, which says what is sent and to whom. */
function AssistantSwitch() {
  const { t } = useTranslation()
  const router = useRouter()
  const consent = useAssistantConsent()
  return (
    <>
      <SettingsGroup>
        <FormSwitchRow
          disabled={consent.enabled === undefined || consent.isSaving}
          hint={t('assistant.settings.hint')}
          label={t('assistant.title')}
          onValueChange={(next) => { if (next) router.push('/more/assistant' as Href); else consent.setEnabled(false) }}
          testID="preferences-assistant"
          value={consent.enabled ?? false}
        />
      </SettingsGroup>
      {consent.loadFailure !== null || consent.saveError ? (
        <SettingsNotice alert message={t(consent.loadFailure !== null ? 'assistant.loadError' : 'settings.ai.saveError')} tone="destructive" />
      ) : null}
    </>
  )
}
