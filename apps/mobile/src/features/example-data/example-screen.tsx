import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, BackHandler, Platform, Pressable, ScrollView, StatusBar, StyleSheet, useWindowDimensions, View } from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'

import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { ExampleBudgets } from './example-budgets'
import { ExampleHome } from './example-home'
import { ExamplePortfolio } from './example-portfolio'
import { ExampleTransactions } from './example-transactions'
import { useExampleHousehold } from './use-example'

const SCREENS = ['home', 'transactions', 'budgets', 'portfolio'] as const
export type ExampleScreenName = (typeof SCREENS)[number]

/** How wide the frame is, where the device leaves no wider margin of its own. */
const FRAME = 8

/** From this text size the bar's button goes under its words instead of beside them. */
const STACKED_FROM = 1.3
/** The bar never scrolls, so its text grows to twice its size and no further: the rest stays readable. */
const BAR_TEXT_MAX = 2

/**
 * Web's `ExampleShell`: the frame that goes round the whole screen, status bar and home indicator
 * included, in a colour the app uses nowhere else, and the bar at its top that says whose data this
 * is not. Both sit outside what scrolls, and nothing closes them. The screens inside take data as
 * props: none of them holds a control that writes, or a link to the person's own screens. The one
 * way out is "Add my own data" (and going back).
 */
export function ExampleScreen({ onOwnData }: { onOwnData: () => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 }
  const stacked = useWindowDimensions().fontScale >= STACKED_FROM
  const [screen, setScreen] = useState<ExampleScreenName>('home')
  // Said again on every screen, with the name of the screen in it.
  const announcement = `${t('exampleData.bar')} ${t(`navigation.${screen}`)}`

  // Android reads the bar again by itself (a live region); iOS has to be told.
  useEffect(() => { if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(announcement) }, [announcement])

  // Android's back goes to the example's Home first, as a bottom tab does, and leaves from there.
  useEffect(() => {
    if (screen === 'home') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setScreen('home')
      return true
    })
    return () => subscription.remove()
  }, [screen])

  return (
    <View
      style={[styles.frame, {
        backgroundColor: palette.example,
        paddingTop: insets.top,
        paddingRight: Math.max(insets.right, FRAME),
        paddingBottom: Math.max(insets.bottom, FRAME),
        paddingLeft: Math.max(insets.left, FRAME),
      }]}
      testID="example-frame"
    >
      {/* The frame is the same pale colour in both themes, so the clock stays dark on it. */}
      <StatusBar animated barStyle="dark-content" />
      <View style={[styles.bar, stacked && styles.barStacked]} testID="example-bar">
        <View accessibilityLabel={announcement} accessibilityLiveRegion="polite" accessible style={[styles.message, stacked && styles.messageStacked]}>
          <Icon color={palette.exampleForeground} name="flask" />
          <Text maxFontSizeMultiplier={BAR_TEXT_MAX} style={[styles.shrink, { color: palette.exampleForeground }]} variant="metaStrong">{t('exampleData.bar')}</Text>
        </View>
        <Pressable
          accessibilityLabel={t('exampleData.action')}
          accessibilityRole="button"
          onPress={onOwnData}
          style={({ pressed }) => [styles.action, { backgroundColor: palette.exampleForeground }, pressed && styles.pressed]}
          testID="example-own-data"
        >
          <Text align="center" maxFontSizeMultiplier={BAR_TEXT_MAX} style={{ color: palette.example }} variant="action">{t('exampleData.action')}</Text>
        </Pressable>
      </View>
      {/* The band is pale on the light canvas, so its inner edge is drawn in the ink. */}
      <View style={[styles.canvas, { backgroundColor: palette.background, borderColor: palette.exampleForeground }]}>
        <Household />
        <Tabs current={screen} onChange={setScreen} />
        {screen === 'home' ? <ExampleHome onOpen={setScreen} />
          : screen === 'transactions' ? <ExampleTransactions />
            : screen === 'budgets' ? <ExampleBudgets /> : <ExamplePortfolio />}
      </View>
    </View>
  )
}

/** The example household, where the person's own name and menu would be. */
function Household() {
  const { t } = useTranslation()
  const { data } = useExampleHousehold()
  return (
    <View style={styles.household} testID="example-household">
      {data ? <Text numberOfLines={1} style={styles.shrink} variant="metaStrong">{data.household.name}</Text> : null}
      <Text tone="muted" variant="label">{t('exampleData.household')}</Text>
    </View>
  )
}

/** The example's own screens, drawn as the shell's section tabs. */
function Tabs({ current, onChange }: { current: ExampleScreenName; onChange: (screen: ExampleScreenName) => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View accessibilityLabel={t('exampleData.nav')} accessibilityRole="tablist" style={[styles.tabs, { borderBottomColor: palette.border }]}>
      <ScrollView contentContainerStyle={styles.tabRow} horizontal showsHorizontalScrollIndicator={false}>
        {SCREENS.map((name) => {
          const selected = name === current
          return (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              key={name}
              onPress={() => onChange(name)}
              style={[styles.tab, selected && { borderBottomColor: palette.primary }]}
              testID={`example-tab-${name}`}
            >
              <Text tone={selected ? 'default' : 'muted'} variant={selected ? 'metaStrong' : 'meta'}>{t(`navigation.${name}`)}</Text>
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}

const { spacing } = themeTokens

const styles = StyleSheet.create({
  frame: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2], paddingHorizontal: spacing[2], paddingVertical: spacing[2] },
  barStacked: { flexDirection: 'column', alignItems: 'stretch' },
  message: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  messageStacked: { flex: 0 },
  shrink: { flexShrink: 1 },
  action: { minHeight: themeTokens.touchTarget.minimum, maxWidth: '100%', justifyContent: 'center', borderRadius: themeTokens.radius.md, paddingHorizontal: spacing[3] },
  pressed: { opacity: 0.72 },
  canvas: { flex: 1, minHeight: 0, borderWidth: 1 },
  household: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: spacing[2], paddingHorizontal: spacing[4], paddingTop: spacing[3] },
  tabs: { borderBottomWidth: 1 },
  tabRow: { gap: spacing[6], paddingHorizontal: spacing[4] },
  tab: { minHeight: themeTokens.size.sectionTab, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
})
