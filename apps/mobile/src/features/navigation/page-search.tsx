import { useRouter, type Href } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, Pressable, StyleSheet, type TextInputInstance } from 'react-native'

import { isWithin, MARKETS_HREF, PRIMARY_DESTINATIONS, SHELL_SECTIONS } from '@/components/shell/navigation'
import { BoxedInput } from '@/components/ui/boxed-input'
import { fieldFrame } from '@/components/ui/field-frame'
import { Icon } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useIosAnnouncement } from '@/components/ui/use-ios-announcement'
import { SETTINGS_HREF } from '@/features/more/settings-destinations'
import { matchesSearch } from '@/lib/formatters/search-text'
import { useFeature } from '@/lib/server/use-instance'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

/** About as long as the sheet takes to slide in. */
const KEYBOARD_DELAY_MS = 300

const MORE_PAGES = ['loans', 'groups', 'assets', 'markets', 'goals', 'reports'] as const

/** Search signed-in destinations locally without fetching records or exposing amounts. */
export function PageSearch() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton accessibilityLabel={t('navigation.search')} icon="search" onPress={() => setOpen(true)} />
      {open ? <SearchSheet onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function SearchSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const { t } = useTranslation()
  const palette = usePalette()
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const input = useRef<TextInputInstance>(null)
  // Android ignores a request for the keyboard until the sheet's window has the input focus, a moment
  // after it shows and with no event for it. `autoFocus` and `onShow` are both too early.
  const focusLate = Platform.OS === 'android'
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!focusLate || !shown) return
    const timer = setTimeout(() => input.current?.focus(), KEYBOARD_DELAY_MS)
    return () => clearTimeout(timer)
  }, [focusLate, shown])
  const marketData = useFeature((features) => features.marketData)
  const matches = [
    ...PRIMARY_DESTINATIONS.map(({ id, href }) => ({ href, label: t(`navigation.${id}`) })),
    ...SHELL_SECTIONS.flatMap((section) => section.pages
      .filter((page) => page.href !== section.href)
      .map((page) => ({ href: page.href, label: `${t(section.labelKey)} · ${t(page.labelKey)}` }))),
    ...MORE_PAGES.map((id) => ({ href: `/${id}`, label: t(`navigation.${id === 'markets' ? 'financialMarkets' : id}`) })),
    ...Object.entries(SETTINGS_HREF).map(([id, href]) => ({
      href,
      label: `${t('navigation.settings')} · ${t(`settings.sections.${id}`)}`,
    })),
  ].filter(({ href }) => marketData || !isWithin(href, MARKETS_HREF)).filter(({ label }) => matchesSearch(query, [label]))
  useIosAnnouncement(matches.length === 0 ? t('navigation.noMatches') : null)

  const visit = (href: string) => {
    onClose()
    router.navigate(href as Href)
  }

  return (
    <Sheet closeLabel={t('common.close')} onClose={onClose} onShow={() => setShown(true)} title={t('navigation.search')} visible>
      <BoxedInput
        ref={input}
        accessibilityLabel={t('navigation.findPage')}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={!focusLate}
        onBlur={() => setFocused(false)}
        onChangeText={setQuery}
        onFocus={() => setFocused(true)}
        onSubmitEditing={() => { if (matches[0]) visit(matches[0].href) }}
        placeholder={t('navigation.findPage')}
        placeholderTextColor={palette.mutedForeground}
        returnKeyType="search"
        style={[styles.input, fieldFrame(palette, focused, false), { color: palette.foreground }]}
        value={query}
      />
      {matches.length === 0 ? <Text accessibilityLiveRegion="polite" tone="muted" variant="meta">{t('navigation.noMatches')}</Text> : null}
      {matches.map(({ href, label }) => (
        <Pressable
          key={href}
          accessibilityLabel={label}
          accessibilityRole="link"
          onPress={() => visit(href)}
          style={({ pressed }) => [styles.row, { borderBottomColor: palette.border }, pressed && { backgroundColor: palette.accent }]}
        >
          <Text style={styles.label} variant="action">{label}</Text>
          <Icon color={palette.mutedForeground} name="chevron-right" size={themeTokens.size.iconSmall} />
        </Pressable>
      ))}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  input: {
    ...textStyles.input,
    minHeight: themeTokens.touchTarget.minimum,
    borderRadius: themeTokens.radius.md,
    paddingHorizontal: themeTokens.layout.fieldInset,
    paddingVertical: themeTokens.spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: themeTokens.touchTarget.minimum,
    borderBottomWidth: 1,
    gap: themeTokens.spacing[3],
    paddingVertical: themeTokens.spacing[2],
  },
  label: { flex: 1 },
})
