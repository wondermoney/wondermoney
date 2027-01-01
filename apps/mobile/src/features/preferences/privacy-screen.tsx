import { useTranslation } from 'react-i18next'

import { FormSwitchRow } from '@/components/ui/form-row'
import { Text } from '@/components/ui/text'
import { SettingsGroup, SettingsNotice, SettingsPage, SettingsSection } from '@/features/more/settings-ui'
import { DataExportSection, type DataExportSectionProps } from '@/features/security/data-export-section'
import { DeleteAccountSection, type DeleteAccountSectionProps } from '@/features/security/delete-account-section'
import { isAnalyticsInstalled } from '@/lib/telemetry/analytics'
import { isErrorReportingInstalled } from '@/lib/telemetry/error-reporting'

import { AiHiddenSection } from './ai-hidden-section'
import { useServiceAnalytics } from './use-service-analytics'

/**
 * Settings › Privacy, in web's order (`components/settings/Privacy.tsx`): the usage analytics and
 * crash report switches, Hide AI features, the data export and, last, deleting the account.
 */
export function PrivacyScreen({ dataExport, deletion, onBack }: {
  dataExport: DataExportSectionProps
  deletion: DeleteAccountSectionProps
  onBack?: () => void
}) {
  const { t } = useTranslation()
  return (
    <SettingsPage backDisabled={deletion.pending} backLabel={t('preferences.back')} onBack={onBack} section="privacy">
      <TelemetrySection />
      <AiHiddenSection />
      <DataExportSection {...dataExport} />
      <DeleteAccountSection {...deletion} />
    </SettingsPage>
  )
}

/**
 * Both switches are on until turned off. They are saved on the account, so they follow the person
 * to the web app and every other device, and kept on this device for the next launch and after
 * signing out.
 *
 * The analytics switch shows wherever something is recorded: the server's service events
 * (`available`) or the app's own usage events, which go only to the build's default server. The
 * crash report switch shows where the app sends crash reports. Anywhere else, one line says so.
 */
export function TelemetrySection() {
  const { t } = useTranslation()
  const telemetry = useServiceAnalytics()
  const showAnalytics = telemetry.available || isAnalyticsInstalled()
  const showCrashReports = isErrorReportingInstalled()
  const locked = !telemetry.loaded || telemetry.isSaving

  return (
    <SettingsSection description={t('settings.privacy.description')} first title={t('settings.privacy.heading')}>
      {showAnalytics || showCrashReports ? (
        <SettingsGroup>
          {showAnalytics ? (
            <FormSwitchRow
              disabled={locked}
              hint={t('settings.privacy.analyticsHint')}
              label={t('settings.privacy.analyticsLabel')}
              onValueChange={telemetry.setAnalyticsEnabled}
              testID="privacy-analytics"
              value={telemetry.analyticsEnabled}
            />
          ) : null}
          {showCrashReports ? (
            <FormSwitchRow
              disabled={locked}
              hint={t('settings.privacy.crashReportsHint')}
              label={t('settings.privacy.crashReportsLabel')}
              onValueChange={telemetry.setCrashReportsEnabled}
              testID="privacy-crash-reports"
              value={telemetry.crashReportsEnabled}
            />
          ) : null}
        </SettingsGroup>
      ) : (
        <Text tone="muted" variant="meta">{t('settings.privacy.none')}</Text>
      )}

      {telemetry.isSaving ? <Text accessibilityRole="alert" tone="muted" variant="label">{t('settings.privacy.saving')}</Text> : null}
      {telemetry.saveError ? <SettingsNotice alert message={t('settings.privacy.saveError')} tone="destructive" /> : null}
      {telemetry.loadError && (showAnalytics || showCrashReports) ? (
        <SettingsNotice alert message={t('settings.privacy.loadError')} tone="destructive" />
      ) : null}
    </SettingsSection>
  )
}
