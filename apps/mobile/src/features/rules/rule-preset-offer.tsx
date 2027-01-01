import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, StyleSheet, View } from 'react-native'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { Button } from '@/components/ui/button'
import { OptionSheet, Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { displayCategoryName } from '@/features/categories/categories-view-model'
import { useHousehold } from '@/features/household/use-household'
import { SettingsNotice } from '@/features/more/settings-ui'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { ApiError } from '@/lib/api/errors'
import { getBetterAuthStoragePrefix } from '@/lib/auth/cookie-prefix'
import { phoneRegion } from '@/lib/i18n/phone-language'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { presetRuleLine } from './rule-presets-contract'
import { useInstallRulePreset, useRulePresetPreview, useRulePresets } from './use-rule-presets'

/**
 * The offer is for a set that is still mostly missing. The country picker remains available
 * to writers after dismissal or installation, and when there is no suggested country.
 */
export function RulePresetOffer({ atLimit = false, onInstalled }: { atLimit?: boolean; onInstalled?: () => void }) {
  const { t, i18n } = useTranslation()
  // The language alone: the API takes the region of `pt-PT` for a country, ahead of the phone's own.
  const language = (i18n.resolvedLanguage ?? i18n.language ?? 'en').split('-')[0]
  const query = useRulePresets({ language, region: phoneRegion() })
  const server = useServerSwitch()?.apiBaseUrl
  const { data: household } = useHousehold()
  const [choosing, setChoosing] = useState(false)
  const [previewing, setPreviewing] = useState<string | null>(null)
  const presets = query.data?.presets ?? []
  const suggested = presets.find((preset) => preset.code === query.data?.suggested)
  // The household response identifies the household by its owner, as for the monthly review.
  const owner = household?.members.find((member) => member.role === 'owner')
  const member = household?.viewerAppuserKey
  const scope = server && owner && member && suggested
    ? `${getBetterAuthStoragePrefix(server)}.rule-preset.${owner.appuserKey}.${member}.${suggested.code}`
    : null

  const name = (code: string) => t(`rulePresets.names.${code}`, { defaultValue: code })

  return (
    <>
      {!atLimit && suggested && scope && suggested.installedCount * 2 < suggested.ruleCount ? (
        <PresetSuggestion
          key={scope}
          scope={scope}
          count={suggested.ruleCount - suggested.installedCount}
          name={name(suggested.code)}
          onPreview={() => setPreviewing(suggested.code)}
        />
      ) : null}
      {query.isError && !presets.length ? (
        <SettingsNotice
          action={<Button label={t('common.retry')} onPress={() => void query.refetch()} size="sm" variant="outline" />}
          alert
          message={t('rulePresets.dialog.error')}
          title={t('rulePresets.browse')}
        />
      ) : (
        <Button
          block
          disabled={!presets.length}
          label={t('rulePresets.browse')}
          onPress={() => setChoosing(true)}
          testID="rules-presets"
          variant="secondary"
        />
      )}
      {choosing ? (
        <OptionSheet
          mode="menu"
          onClose={() => setChoosing(false)}
          onSelect={setPreviewing}
          options={presets.map(({ code }) => ({ label: name(code), value: code }))}
          title={t('rulePresets.choose')}
          visible
        />
      ) : null}
      {previewing ? <RulePresetSheet atLimit={atLimit} code={previewing} name={name(previewing)} onClose={() => setPreviewing(null)} onInstalled={onInstalled} /> : null}
    </>
  )
}

function PresetSuggestion({ scope, count, name, onPreview }: { scope: string; count: number; name: string; onPreview: () => void }) {
  const { t } = useTranslation()
  const { loaded, dismissed, dismiss } = useTimedDismissal(scope, Number.MAX_SAFE_INTEGER)
  useTrackNudgeShown('ready_made_rules', loaded && !dismissed)
  if (!loaded || dismissed) return null

  return (
    <SettingsNotice
      action={(
        <View style={styles.actions}>
          <Button
            label={t('rulePresets.offer.dismiss')}
            onPress={() => {
              captureAnalyticsEvent('in_app_nudge_interacted', { action: 'dismissed', nudge: 'ready_made_rules' })
              dismiss()
            }}
            size="sm"
            variant="ghost"
          />
          <Button
            label={t('rulePresets.offer.preview')}
            onPress={() => {
              captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'ready_made_rules' })
              onPreview()
            }}
            size="sm"
            variant="secondary"
          />
        </View>
      )}
      message={t('rulePresets.offer.description', { count })}
      title={t('rulePresets.offer.title', { name })}
    />
  )
}

/** Every rule a preset would add, and the one button that adds them. */
export function RulePresetSheet({ atLimit = false, code, name, onClose, onInstalled }: { atLimit?: boolean; code: string; name: string; onClose: () => void; onInstalled?: () => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const preview = useRulePresetPreview(code)
  const install = useInstallRulePreset()
  const ready = preview.isSuccess && !preview.isFetching
  const lines = ready ? preview.data.rules.map(presetRuleLine) : []
  const toAdd = lines.filter((line) => line.status === 'new').length

  const confirm = () => {
    if (atLimit || !ready || toAdd === 0 || install.isPending) return
    install.mutate(code, {
      onSuccess: ({ created }) => {
        onClose()
        Alert.alert(t('rulePresets.installed', { count: created.length }), undefined, [
          { text: t('common.done'), onPress: () => { if (created.length > 0) onInstalled?.() } },
        ])
      },
      onError: (error) => {
        const refusal = error instanceof ApiError ? error : null
        if (refusal?.code === 'demo-forbidden') Alert.alert(t('rules.demoWriteBlocked'))
        else if (refusal?.code === 'household-read-only') Alert.alert(t('common.householdReadOnly'))
        else Alert.alert(t('rulePresets.installError'), refusal?.serverCode === 'rule_limit_reached' && refusal.max ? t('rulePresets.limitReached', { max: refusal.max }) : undefined)
      },
    })
  }

  return (
    <Sheet
      closeLabel={t('common.close')}
      footer={(
        <View style={styles.actions}>
          <Button label={t('common.cancel')} onPress={onClose} variant="secondary" />
          <Button
            disabled={atLimit || !ready || toAdd === 0 || install.isPending}
            label={t('rulePresets.dialog.install', { count: toAdd })}
            loading={install.isPending}
            onPress={confirm}
          />
        </View>
      )}
      onClose={onClose}
      title={t('rulePresets.dialog.title', { name })}
      visible
    >
      <View style={styles.body}>
        <Text tone="muted" variant="meta">{t('rulePresets.dialog.description')}</Text>
        {preview.isFetching ? <Text tone="muted" variant="meta">{t('rulePresets.dialog.loading')}</Text> : null}
        {preview.isError && !preview.isFetching ? (
          <>
            <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('rulePresets.dialog.error')}</Text>
            <Button label={t('common.retry')} onPress={() => void preview.refetch()} size="sm" variant="secondary" />
          </>
        ) : null}
        {lines.map((line) => {
          const sets = [
            line.category ? displayCategoryName({ name: line.category, isSystemCategory: true }, t) : null,
            line.merchant ? t('rulePresets.dialog.merchant', { name: line.merchant }) : null,
            line.status === 'new' ? null : t(`rulePresets.status.${line.status}`),
          ].filter(Boolean).join(' · ')
          const matches = [
            t('rulePresets.dialog.matches', { values: line.matches.join(', ') }),
            ...line.excludes.map((value) => t('rulePresets.dialog.excludes', { value })),
          ].join(' ')
          return (
            <View accessible key={line.name} style={[styles.row, { borderBottomColor: palette.border }]} testID={`rule-preset-${line.name}`}>
              <Text tone={line.status === 'new' ? 'default' : 'muted'} variant="metaStrong">{line.name}</Text>
              <Text tone="muted" variant="meta">{matches}</Text>
              <Text variant="meta">{sets}</Text>
            </View>
          )
        })}
        {ready && toAdd === 0 ? <Text tone="muted" variant="meta">{t('rulePresets.dialog.nothing')}</Text> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: themeTokens.spacing[2] },
  body: { gap: themeTokens.spacing[2], paddingBottom: themeTokens.spacing[2] },
  row: { gap: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[2], borderBottomWidth: StyleSheet.hairlineWidth },
})
