import { useRouter } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { activeDestination, PRIMARY_DESTINATIONS } from '@/components/shell/navigation'
import { BesideScreensProvider } from '@/components/ui/content-column'
import { Icon } from '@/components/ui/icon'
import { UnderTopBarProvider } from '@/components/ui/screen-safe-area'
import { useSharedLabelSize } from '@/components/ui/use-shared-label-size'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

const WIDE_BREAKPOINT = 1024
const RAIL_WIDTH = 248

/**
 * Floor for `adjustsFontSizeToFit` on the bottom labels' first frame, before they are
 * measured: keeps long single-word translations (e.g. Spanish "Presupuestos", Portuguese
 * "Orçamentos") on one line without breaking mid-word or shrinking past legibility.
 */
const BOTTOM_LABEL_MIN_FONT_SCALE = 0.7
/** Beside each bottom label: 4pt between neighbours, which leaves 68pt per tab on a 360pt phone. */
const BOTTOM_LABEL_PADDING = themeTokens.spacing[1] / 2
/** The selected tab's weight, the wider of the two. */
const MEASURED_LABEL = { ...textStyles.label, fontFamily: themeTokens.typography.roles.interface.fontFamily, fontWeight: '500' } as const

/**
 * Mount the bar outside the stack so detail screens retain the same five
 * destinations as the tab roots. The stack never unmounts when chrome changes.
 */
export function ProductNavigation({
  pathname, visible, demo, children,
}: { pathname: string; visible: boolean; demo: boolean; children: ReactNode }) {
  const { width } = useWindowDimensions()
  const wide = width >= WIDE_BREAKPOINT
  const bar = visible ? <ProductBar pathname={pathname} wide={wide} /> : null

  return (
    <BesideScreensProvider width={wide && visible ? RAIL_WIDTH : 0}>
      <View style={[styles.frame, wide && styles.wide]}>
        {wide ? bar : null}
        <UnderTopBarProvider active={visible || demo} bottom={visible && !wide}>
          <View style={styles.frame}>{children}</View>
        </UnderTopBarProvider>
        {wide ? null : bar}
      </View>
    </BesideScreensProvider>
  )
}

function ProductBar({ pathname, wide }: { pathname: string; wide: boolean }) {
  const { t } = useTranslation()
  const router = useRouter()
  const palette = usePalette()
  const active = activeDestination(pathname)
  const mainNavigationLabel = t('navigation.mainNavigation')
  const [barWidth, setBarWidth] = useState(0)
  const labels = PRIMARY_DESTINATIONS.map(({ id }) => t(`navigation.${id}`))
  const { measured, size, measure } = useSharedLabelSize({
    labels,
    style: MEASURED_LABEL,
    roomFor: () => barWidth > 0 ? labels.map(() => barWidth / labels.length - BOTTOM_LABEL_PADDING * 2) : null,
    testID: 'product-bottom-measure',
  })
  const targets = PRIMARY_DESTINATIONS.map(({ id, href, icon }, index) => {
    const selected = id === active
    const label = labels[index]!

    return (
      <Pressable
        key={id}
        accessibilityLabel={label}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        onPress={() => { if (pathname !== href) router.navigate(href) }}
        style={({ pressed }) => [
          styles.target,
          wide ? styles.railTarget : styles.bottomTarget,
          // Web: the bottom bar marks current with ink and weight only; the
          // sidebar (the rail's counterpart) gives it violet on a 10% wash.
          wide && selected && { backgroundColor: palette.primarySoft },
          pressed && styles.pressed,
        ]}
      >
        <Icon
          name={icon}
          size={themeTokens.size.icon}
          weight={selected ? 'semibold' : 'regular'}
          color={wide ? (selected ? palette.primary : palette.mutedForeground) : selected ? palette.foreground : palette.mutedForeground}
        />
        <Text
          allowFontScaling
          {...(!wide && {
            adjustsFontSizeToFit: !measured,
            minimumFontScale: BOTTOM_LABEL_MIN_FONT_SCALE,
            numberOfLines: 1,
          })}
          style={[
            styles.label,
            wide ? styles.railLabel : [styles.bottomLabel, size],
            {
              color: wide ? (selected ? palette.primary : palette.foreground) : selected ? palette.foreground : palette.mutedForeground,
              fontWeight: selected ? '500' : '400',
            },
          ]}
        >
          {label}
        </Text>
      </Pressable>
    )
  })

  return (
    <SafeAreaView
      edges={wide ? ['bottom', 'left'] : ['bottom', 'left', 'right']}
      style={[
        wide ? styles.railSafeArea : null,
        { backgroundColor: palette.background, borderColor: palette.border },
      ]}
    >
      {wide ? (
        <ScrollView
          testID="product-rail"
          accessibilityLabel={mainNavigationLabel}
          accessibilityRole="tablist"
          contentContainerStyle={styles.rail}
        >
          {targets}
        </ScrollView>
      ) : (
        <View testID="product-bottom-bar" accessibilityLabel={mainNavigationLabel} accessibilityRole="tablist" onLayout={({ nativeEvent }) => setBarWidth(nativeEvent.layout.width)} style={styles.bottomBar}>
          {measure}
          {targets}
          <View pointerEvents="none" style={[styles.rule, { backgroundColor: palette.border }]} />
        </View>
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  wide: { flexDirection: 'row' },
  railSafeArea: {
    width: RAIL_WIDTH,
    borderRightWidth: 1,
  },
  rail: {
    flexGrow: 1,
    paddingHorizontal: themeTokens.spacing[3],
    paddingVertical: themeTokens.spacing[4],
    gap: themeTokens.spacing[1],
  },
  // Web BottomNav: a plain `h-16` bar, five equal cells, hairline on top. It grows with large text, so the icons are never cut off.
  rule: { position: 'absolute', top: 0, left: 0, right: 0, height: 1 },
  bottomBar: {
    flexDirection: 'row',
    minHeight: themeTokens.size.bottomBar,
    alignItems: 'center',
  },
  target: {
    position: 'relative',
    minHeight: themeTokens.touchTarget.minimum,
    minWidth: themeTokens.touchTarget.minimum,
    borderRadius: themeTokens.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  railTarget: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    paddingHorizontal: themeTokens.spacing[4],
    paddingVertical: themeTokens.spacing[3],
    gap: themeTokens.spacing[3],
  },
  bottomTarget: {
    flex: 1,
    minHeight: themeTokens.size.bottomBar,
    paddingHorizontal: BOTTOM_LABEL_PADDING,
    paddingVertical: themeTokens.spacing[2],
    gap: 2,
    borderRadius: 0,
  },
  pressed: { opacity: 0.72 },
  label: {
    fontFamily: themeTokens.typography.roles.interface.fontFamily,
  },
  railLabel: { ...textStyles.meta, flexShrink: 1 },
  bottomLabel: { ...textStyles.label, alignSelf: 'stretch', textAlign: 'center' },
})
