import { useRouter, type Href } from 'expo-router'
import { useState, type ReactElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Pressable,
  StyleSheet,
  View,
  type RefreshControlProps,
  type TextInputProps,
} from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { BoxedInput } from '@/components/ui/boxed-input'
import { fieldFrame } from '@/components/ui/field-frame'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { BackControl } from '@/components/ui/back-control'
import { FORM_ROW_HEIGHT } from '@/components/ui/form-row'
import { Icon, type IconName } from '@/components/ui/icon'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { SelectTrigger } from '@/components/ui/select-trigger'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

import { getRuntimeAppVersion } from './app-display-info'
import { SETTINGS_HREF, type SettingsSectionId } from './settings-destinations'
import { formatAppVersion } from './version-info'

export { SETTINGS_HREF, type SettingsSectionId } from './settings-destinations'

/**
 * Web's Settings page at phone width (`app/[locale]/(full-layout)/settings/page.tsx`):
 * a "Settings" title, one full-width select naming the current section, then that
 * section. Mobile keeps one route per section; the select switches between them.
 */
const SETTINGS_GROUPS: readonly { key: 'account' | 'money' | 'preferences'; sections: readonly SettingsSectionId[] }[] = [
  { key: 'account', sections: ['profile', 'security', 'privacy', 'household'] },
  { key: 'money', sections: ['connections', 'categories', 'tags', 'rules'] },
  { key: 'preferences', sections: ['appearance', 'notifications'] },
]

export type SettingsPageProps = {
  section: SettingsSectionId
  children?: ReactNode
  /** Accessible name of the back link ("Back to More"). */
  backLabel?: string
  onBack?: () => void
  backDisabled?: boolean
  refreshControl?: ReactElement<RefreshControlProps>
  /** The labelled action beside the Settings title (for example, Add category). */
  primaryAction?: ReactNode
  testID?: string
}

export function SettingsPage({ section, children, backLabel, onBack, backDisabled, refreshControl, primaryAction, testID }: SettingsPageProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const router = useRouter()
  const [picking, setPicking] = useState(false)

  const groups = SETTINGS_GROUPS.map((group) => ({
    label: t(`settings.groups.${group.key}`),
    options: group.sections.map((id) => ({ value: id, label: t(`settings.sections.${id}`) })),
  }))

  return (
    <View style={[styles.safe, { backgroundColor: palette.background }]}>
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} testID={testID}>
      <FormScrollView
        contentContainerStyle={styles.content}
        refreshControl={refreshControl}
      >
        <View style={styles.page}>
          <View style={styles.head}>
            <BackControl disabled={backDisabled} fallback="/more" label={backLabel} onPress={onBack} />
            <PageHeader
              primaryAction={primaryAction}
              title={t('settings.title')}
              actions={(
                <SelectTrigger
                  accessibilityLabel={t('settings.title')}
                  block
                  onPress={() => setPicking(true)}
                  testID="settings-section-select"
                  value={t(`settings.sections.${section}`)}
                />
              )}
            />
          </View>
          <View style={styles.body}>
            {children}
            {section === 'profile' ? <SettingsAppVersion /> : null}
          </View>
        </View>
      </FormScrollView>
      <OptionSheet
        groups={groups}
        onClose={() => setPicking(false)}
        onSelect={(next) => {
          setPicking(false)
          if (next !== section) router.replace(SETTINGS_HREF[next] as Href)
        }}
        title={t('settings.title')}
        value={section}
        visible={picking}
      />
    </SafeAreaView>
    </View>
  )
}

function SettingsAppVersion() {
  const { t } = useTranslation()
  const appVersion = getRuntimeAppVersion()
  if (!appVersion) return null

  return (
    <SettingsSection title={t('settings.about.heading')}>
      <SettingsGroup>
        <SettingsValueRow label={t('settings.about.appVersion')} value={formatAppVersion(appVersion)} />
        {appVersion.updateId ? (
          <SettingsValueRow label={t('settings.about.updateId')} value={appVersion.updateId.slice(0, 8)} />
        ) : null}
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * A settings section uses the same spacing and heading as `Section variant="open"`.
 */
export function SettingsSection({ title, description, children, first = false, testID }: {
  title: string
  description?: string
  children?: ReactNode
  /** The first block has no space above it. */
  first?: boolean
  testID?: string
}) {
  return (
    <View style={[styles.section, !first && styles.sectionSpaced]} testID={testID}>
      <View style={styles.sectionHead}>
        <Text accessibilityRole="header" variant="heading">{title}</Text>
        {description ? <Text tone="muted" variant="meta">{description}</Text> : null}
      </View>
      {children}
    </View>
  )
}

/** A web `h4` inside a section ("Members", "Invite a partner"). */
export function SettingsSubheading({ title, description }: { title: string; description?: string }) {
  return (
    <View style={styles.subhead}>
      <Text accessibilityRole="header" variant="bodyStrong">{title}</Text>
      {description ? <Text tone="muted" variant="meta">{description}</Text> : null}
    </View>
  )
}

/**
 * A run of settings rows on the canvas with hairlines between them, as web's settings: no box.
 * The rows reach the screen's edges, so a pressed row is tinted across, and their text lines up
 * with the page's.
 */
export function SettingsGroup({ children, testID }: { children: ReactNode; testID?: string }) {
  const palette = usePalette()
  const rows = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean) as ReactNode[]
  return (
    <View style={styles.group} testID={testID}>
      {rows.map((row, index) => (
        <View key={index}>
          {index > 0 ? <View style={[styles.hairline, { backgroundColor: palette.border }]} /> : null}
          {row}
        </View>
      ))}
    </View>
  )
}

/**
 * A settings row that goes somewhere: a 56pt row with an optional leading glyph,
 * a 14/500 label (up to two lines, for long translations and large text), an optional muted
 * value and a trailing chevron (or the external-link glyph when it leaves the app). Put it in
 * a `SettingsGroup`.
 */
export function SettingsNavRow({ variant = 'setting', label, icon, value, count, onPress, accessibilityLabel, external = false, busy = false, destructive = false, trailing = true, testID }: {
  variant?: 'setting' | 'destination'
  label: string
  /**
   * A count pill before the chevron (web's muted Badge, as in `Button`'s `count`). Hidden at 0.
   * Put the count in `accessibilityLabel` too; the pill itself is not read separately.
   */
  count?: number
  /** `false` drops the chevron, for a row that acts in place (Sign out). */
  trailing?: boolean
  icon?: IconName
  value?: string
  onPress: () => void
  accessibilityLabel?: string
  external?: boolean
  busy?: boolean
  destructive?: boolean
  testID?: string
}) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ busy }}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.navRow,
        variant === 'destination' && styles.destinationRow,
        focused && [styles.rowFocused, { borderColor: palette.ring }],
        pressed && { backgroundColor: palette.muted },
      ]}
      testID={testID}
    >
      {icon && variant === 'destination' ? (
        <View style={[styles.destinationMark, { backgroundColor: palette.muted }]}>
          <Icon color={palette.mutedForeground} name={icon} size={themeTokens.size.iconSmall} />
        </View>
      ) : icon ? (
        <Icon color={destructive ? palette.destructiveText : palette.foreground} name={icon} size={themeTokens.size.iconSmall} />
      ) : null}
      <Text numberOfLines={2} style={styles.navLabel} tone={destructive ? 'destructive' : 'default'} variant="metaStrong">{label}</Text>
      {value ? <Text numberOfLines={1} style={styles.navValue} tone="muted" variant="body">{value}</Text> : null}
      {count !== undefined && count > 0 ? (
        <View style={[styles.count, { backgroundColor: palette.secondary, borderColor: palette.border }]} testID={testID ? `${testID}-count` : undefined}>
          <Text style={[styles.countLabel, { color: palette.secondaryForeground }]} variant="label">{count}</Text>
        </View>
      ) : null}
      {destructive || !trailing ? null : <Icon color={palette.mutedForeground} name={external ? 'external-link' : 'chevron-right'} size={themeTokens.size.iconSmall} />}
    </Pressable>
  )
}

/**
 * A read-only settings row: the label left, the value right (muted when it is
 * the "not provided" stand-in). One accessible element reading "label, value".
 */
export function SettingsValueRow({ label, value, missing }: { label: string; value: string | null; missing?: string }) {
  const shown = value ?? missing ?? ''
  return (
    <View accessible accessibilityLabel={`${label}, ${shown}`} style={styles.navRow}>
      <Text numberOfLines={1} style={styles.valueLabel} variant="body">{label}</Text>
      <Text ellipsizeMode="middle" numberOfLines={1} style={styles.valueText} tone={value ? 'default' : 'muted'} variant="body">{shown}</Text>
    </View>
  )
}

/** Label above the control (web `FormLabel`: `text-sm font-medium`, `gap-2`). */
export function SettingsField({ label, error, children, required = false }: {
  label: string
  error?: string | null
  children: ReactNode
  required?: boolean
}) {
  return (
    <View style={styles.field}>
      <Text variant="metaStrong">{required ? `${label} *` : label}</Text>
      {children}
      {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
    </View>
  )
}

/**
 * Use the shared input frame and 16pt value. `readOnly` keeps
 * the field look for a value that can't be edited here (Profile's email).
 */
export function SettingsInput({ invalid = false, readOnly = false, style, onFocus, onBlur, ...rest }: TextInputProps & {
  invalid?: boolean
  readOnly?: boolean
}) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <BoxedInput
      allowFontScaling
      editable={readOnly ? false : rest.editable}
      onBlur={(event) => { setFocused(false); onBlur?.(event) }}
      onFocus={(event) => { setFocused(true); onFocus?.(event) }}
      placeholderTextColor={palette.mutedForeground}
      {...rest}
      {...(readOnly ? { editable: false } : {})}
      style={[
        styles.input,
        {
          color: palette.foreground,
          backgroundColor: palette.card,
          ...fieldFrame(palette, focused, invalid),
        },
        rest.editable === false && !readOnly ? styles.inputDisabled : null,
        style,
      ]}
    />
  )
}

/**
 * Web's `Switch` row (Notifications): text on the left, the switch at the
 * end, hairline between rows. The native switch takes the primary track.
 */
export function SettingsSwitchRow({ title, description, children, value, onValueChange, disabled = false, accessibilityLabel, separated = false }: {
  title: string
  description?: string
  children?: ReactNode
  value: boolean
  onValueChange: (next: boolean) => void
  disabled?: boolean
  accessibilityLabel: string
  separated?: boolean
}) {
  const palette = usePalette()
  return (
    <View style={[styles.switchRow, separated && { borderTopWidth: 1, borderTopColor: palette.border }]}>
      <View style={styles.switchText}>
        <Text variant="bodyStrong">{title}</Text>
        {description ? <Text tone="muted" variant="meta">{description}</Text> : null}
        {children}
      </View>
      <SettingsSwitch
        accessibilityLabel={accessibilityLabel}
        checked={value}
        disabled={disabled}
        onToggle={onValueChange}
      />
    </View>
  )
}

/**
 * Web's `Switch` (`components/ui/Switch.tsx`): a 44x24 pill, `bg-primary` when
 * on and `bg-input` when off, a 20pt canvas thumb, a 2pt ring on focus. Drawn
 * rather than native so it matches web and keeps press semantics in tests.
 */
export function SettingsSwitch({ checked, disabled = false, accessibilityLabel, onToggle }: {
  checked: boolean
  disabled?: boolean
  accessibilityLabel: string
  onToggle: (next: boolean) => void
}) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked, disabled, busy: disabled }}
      disabled={disabled}
      hitSlop={10}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={() => onToggle(!checked)}
      style={({ pressed }) => [
        styles.track,
        { backgroundColor: checked ? palette.primary : palette.input },
        focused && { borderColor: palette.ring },
        (pressed || disabled) && { opacity: disabled ? 0.5 : 0.85 },
      ]}
    >
      <View style={[styles.thumb, { backgroundColor: palette.background, alignSelf: checked ? 'flex-end' : 'flex-start' }]} />
    </Pressable>
  )
}

/** A bordered notice on the canvas (stale data, a failed save). Hairline, `-text` ink for status, no tint. */
export function SettingsNotice({ title, message, tone = 'default', action, alert = false }: {
  title?: string
  message: string
  tone?: 'default' | 'destructive'
  action?: ReactNode
  alert?: boolean
}) {
  const palette = usePalette()
  return (
    <View style={[styles.notice, { borderColor: tone === 'destructive' ? palette.destructiveText : palette.border }]}>
      {title ? <Text accessibilityRole={alert ? 'alert' : 'header'} variant="metaStrong">{title}</Text> : null}
      <Text
        accessibilityLabel={alert && !title ? message : undefined}
        accessibilityRole={alert && !title ? 'alert' : undefined}
        accessible
        tone={tone === 'destructive' ? 'destructive' : title ? 'muted' : 'default'}
        variant="meta"
      >
        {message}
      </Text>
      {action}
    </View>
  )
}

/** Loading placeholder for a settings section: three muted bars, announced as progress. */
export function SettingsLoading({ label }: { label: string }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={label} accessibilityRole="progressbar" style={styles.loading}>
      {[0.5, 1, 1].map((width, index) => (
        <View key={index} style={[styles.skeleton, { width: `${width * 100}%`, backgroundColor: palette.muted }]} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn },
  head: { gap: themeTokens.spacing[2] },
  body: { paddingTop: themeTokens.spacing[8] },
  section: { gap: themeTokens.spacing[4] },
  sectionSpaced: { marginTop: themeTokens.layout.pageGap },
  sectionHead: { gap: themeTokens.spacing[1] },
  subhead: { gap: themeTokens.spacing[1] },
  field: { gap: themeTokens.spacing[2] },
  group: { marginHorizontal: -themeTokens.layout.screenPadding },
  hairline: { height: 1, marginHorizontal: themeTokens.layout.screenPadding },
  navRow: {
    minHeight: FORM_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[3],
    paddingHorizontal: themeTokens.spacing[4],
    paddingVertical: themeTokens.spacing[2],
  },
  destinationRow: { minHeight: themeTokens.layout.rowMinHeight },
  destinationMark: {
    width: themeTokens.mark.md,
    height: themeTokens.mark.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: themeTokens.radius.lg,
  },
  rowFocused: { borderWidth: 2, borderRadius: themeTokens.radius.md },
  navLabel: { flex: 1, minWidth: 0 },
  valueLabel: { flexShrink: 0, maxWidth: '50%' },
  count: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderRadius: themeTokens.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countLabel: { fontWeight: '500' },
  navValue: { flexShrink: 1, minWidth: 0, maxWidth: '50%', textAlign: 'right' },
  valueText: { flex: 1, minWidth: 0, textAlign: 'right' },
  input: {
    ...textStyles.input,
    minHeight: themeTokens.size.control,
    borderRadius: themeTokens.radius.md,
    paddingHorizontal: themeTokens.layout.fieldInset,
    paddingVertical: themeTokens.spacing[2],
  },
  inputDisabled: { opacity: 0.5 },
  switchRow: {
    minHeight: themeTokens.touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[4],
    paddingVertical: themeTokens.spacing[4],
  },
  switchText: { flex: 1, gap: themeTokens.spacing[1] },
  track: { width: 44, height: 24, borderRadius: themeTokens.radius.pill, borderWidth: 2, borderColor: 'transparent', justifyContent: 'center' },
  thumb: { width: 20, height: 20, borderRadius: themeTokens.radius.pill },
  notice: {
    borderWidth: 1,
    borderRadius: themeTokens.radius.md,
    padding: themeTokens.spacing[4],
    gap: themeTokens.spacing[2],
    alignItems: 'flex-start',
  },
  loading: { gap: themeTokens.spacing[4] },
  skeleton: { height: themeTokens.size.control, borderRadius: themeTokens.radius.md },
})
