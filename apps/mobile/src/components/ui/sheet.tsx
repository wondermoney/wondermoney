import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  AccessibilityInfo,
  Keyboard,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type AccessibilityRole,
  type KeyboardEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native'
import { useTranslation } from 'react-i18next'
import { KeyboardEvents, useKeyboardContext } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated'

import { Button } from '@/components/ui/button'
import { useSheetPanelStyle } from '@/components/ui/content-column'
import { fieldFrame } from '@/components/ui/field-frame'
import { Icon } from '@/components/ui/icon'
import { useReportOverlay } from '@/components/ui/open-overlays'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { matchesSearch } from '@/lib/formatters/search-text'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

/** The rule on both platforms: the keyboard counts only while a text field, anywhere in the app, has focus. */
const hasFocusedField = () => TextInput.State.currentlyFocusedInput() != null

/**
 * How far a bottom sheet rises on iOS: the part of the window the docked
 * keyboard covers while a text field has focus, anywhere in the app. That
 * includes the frame iPadOS reports for a hardware keyboard's shortcut bar,
 * about 70pt. A sheet opened from a focused field starts on the bottom edge:
 * the field has been blurred by then (`useFieldBlurred`). It is 0 with nothing
 * focused, once iOS says the keyboard is hiding, and for a floating keyboard,
 * which doesn't reach the bottom edge. Android's lift is `useAndroidKeyboardLift`.
 */
function useIosKeyboardInset(enabled: boolean): number {
  const { height } = useWindowDimensions()
  // The keyboard of a focused field, in window points; null when it doesn't count.
  const [keyboard, setKeyboard] = useState<{ top: number; bottom: number } | null>(null)
  const last = useRef<string>('null')

  useEffect(() => {
    if (!enabled) return
    // Between iOS's "will show" and "will hide". A frame reported outside that span, as iPadOS does
    // for the shortcut bar when a hardware keyboard connects, is not a keyboard showing.
    let shown = Keyboard.isVisible()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const move = (event: KeyboardEvent) => {
      const frame = event.endCoordinates
      const next = shown && frame.height > 0 && hasFocusedField()
        ? { top: frame.screenY, bottom: frame.screenY + frame.height }
        : null
      const key = JSON.stringify(next)
      if (key === last.current) return
      last.current = key
      if (event.duration) {
        // As React Native's KeyboardAvoidingView does: the panel moves with the keyboard.
        LayoutAnimation.configureNext({
          duration: event.duration,
          update: { duration: event.duration, type: LayoutAnimation.Types[event.easing] ?? LayoutAnimation.Types.keyboard },
        })
      }
      setKeyboard(next)
    }
    // A tapped field's focus reaches JavaScript just after the keyboard's frame, so the frame is read a tick later.
    const moveSoon = (event: KeyboardEvent) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        move(event)
      }, 0)
      timers.add(timer)
    }
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', (event) => {
        shown = true
        moveSoon(event)
      }),
      // The keyboard changing size while it shows: the predictive bar, rotation, a hardware keyboard connecting.
      Keyboard.addListener('keyboardWillChangeFrame', moveSoon),
      // Once more when the keyboard is up, should the focus have come later still.
      Keyboard.addListener('keyboardDidShow', move),
      Keyboard.addListener('keyboardWillHide', (event) => {
        shown = false
        move(event)
      }),
    ]
    return () => {
      subscriptions.forEach((subscription) => subscription.remove())
      timers.forEach(clearTimeout)
      last.current = 'null'
      setKeyboard(null)
    }
  }, [enabled])

  // A docked keyboard reaches the window's bottom edge; a floating one doesn't, and the sheet stays put.
  if (!keyboard || keyboard.bottom < height - 1) return 0
  return Math.max(0, height - keyboard.top)
}

/**
 * Whether a bottom sheet follows the keyboard on Android: from the keyboard
 * starting to show while a text field has focus (the same rule as iOS) until
 * it has hidden. Android draws edge-to-edge, so no window resizes for the
 * keyboard, and a Modal is a dialog window of its own that React Native's
 * Keyboard module doesn't follow. keyboard-controller does: when a Modal
 * shows, `KeyboardProvider` attaches its inset listener to the dialog's
 * window, so its events and its animated height work inside the sheet. It
 * also resets the keyboard to hidden then, as Android closes the keyboard
 * when a dialog opens, so a sheet opened from a focused field rests on the
 * bottom edge.
 *
 * A shared value, written straight from the keyboard's events, so the
 * panel starts to move with the keyboard's first frame rather than after a
 * React render.
 */
function useAndroidKeyboardLift(): SharedValue<boolean> {
  const lifted = useSharedValue(false)

  useEffect(() => {
    if (Platform.OS !== 'android') return
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const follow = () => {
      lifted.value = hasFocusedField()
    }
    const subscriptions = [
      KeyboardEvents.addListener('keyboardWillShow', () => {
        follow()
        // As on iOS, a tapped field's focus may reach JavaScript after the keyboard starts to move.
        const timer = setTimeout(() => {
          timers.delete(timer)
          follow()
        }, 0)
        timers.add(timer)
      }),
      // Once more when the keyboard is up, should the focus have come later still.
      KeyboardEvents.addListener('keyboardDidShow', follow),
      // While it hides, the panel rides the keyboard's height down to the bottom edge.
      KeyboardEvents.addListener('keyboardDidHide', () => {
        lifted.value = false
      }),
    ]
    return () => {
      subscriptions.forEach((subscription) => subscription.remove())
      timers.forEach(clearTimeout)
      lifted.value = false
    }
  }, [lifted])

  return lifted
}

/**
 * The scrim's padding that lifts the panel onto the keyboard. On Android it
 * tracks keyboard-controller's animated height frame by frame, as the
 * keyboard moves: a layout animation set off by the keyboard's events doesn't
 * run there, and the panel jumped ahead of the keyboard. With the app
 * edge-to-edge, `KeyboardProvider` counts the navigation bar as translucent,
 * so that height is the keyboard's whole inset from the window's bottom
 * edge, navigation bar included. Lifted by it, the panel sits above the bar
 * and its `SafeAreaView` pads nothing at the bottom, so the panel rests flush
 * on the keyboard. A floating keyboard has no inset and lifts nothing.
 */
function useSheetKeyboardLiftStyle() {
  const iosInset = useIosKeyboardInset(Platform.OS === 'ios')
  const androidLifted = useAndroidKeyboardLift()
  // Negative while the keyboard shows: 0 down to minus its height.
  const keyboardHeight = useKeyboardContext().reanimated.height
  const androidStyle = useAnimatedStyle(() => ({ paddingBottom: androidLifted.value ? Math.max(0, -keyboardHeight.value) : 0 }))
  return Platform.OS === 'android' ? androidStyle : { paddingBottom: iosInset }
}

/** How long a sheet waits for a keyboard to hide that may not be there: a hardware keyboard has none. */
const BLUR_LIMIT_MS = 250

/**
 * Whether a sheet asked for with `visible` may show. On iOS it waits for a focused field to be blurred.
 *
 * UIKit remembers the focused field when a Modal is presented and gives it back the focus, and the
 * keyboard, when the Modal goes. Neither React Native nor react-native-screens has a say in that, so
 * the field has to be blurred natively before the Modal is presented. Blurring it and showing the Modal
 * one render later is too soon: a mount step always takes the newest tree, so the Modal can be presented
 * by a step queued before the blur. `keyboardWillHide` can only come after the blur. With no field
 * focused the sheet shows in the same render.
 */
function useFieldBlurred(visible: boolean): boolean {
  const [state, setState] = useState({ visible: false, waiting: false })
  // Decided while rendering, so a sheet that need not wait is not drawn a render late.
  if (visible !== state.visible) setState({ visible, waiting: visible && Platform.OS === 'ios' && hasFocusedField() })
  const { waiting } = state

  useEffect(() => {
    if (!waiting) return
    const show = () => setState((current) => ({ ...current, waiting: false }))
    const subscription = Keyboard.addListener('keyboardWillHide', show)
    const limit = setTimeout(show, BLUR_LIMIT_MS)
    Keyboard.dismiss()
    return () => {
      subscription.remove()
      clearTimeout(limit)
    }
  }, [waiting])

  return visible && !waiting
}

/**
 * The modal under every bottom sheet: the scrim over the whole window, a tap
 * anywhere on it closes, and the panel (`children`) rests on the bottom edge,
 * or on the keyboard while a field in it has focus (`useSheetKeyboardLiftStyle`).
 * The panel is the scrim's own child, so a `maxHeight` percentage is a share
 * of the window above the keyboard: a wrapper sized to the panel's content
 * would shrink the panel by that share and leave a gap under it.
 * Where the panel is narrower than the window (iPad, `useSheetPanelStyle`),
 * the strips beside it dim and dismiss too.
 */
export function SheetModal({
  visible,
  onShow,
  onClose,
  dismissLabel,
  dismissRole,
  children,
}: {
  onShow?: () => void
  visible: boolean
  onClose: () => void
  /** The scrim's accessible name. */
  dismissLabel: string
  dismissRole?: AccessibilityRole
  children: ReactNode
}) {
  useReportOverlay(visible)
  const shown = useFieldBlurred(visible)
  return (
    <Modal animationType="slide" onShow={onShow} onRequestClose={onClose} transparent visible={shown}>
      <SheetScrim dismissLabel={dismissLabel} dismissRole={dismissRole} onClose={onClose}>
        {children}
      </SheetScrim>
    </Modal>
  )
}

/**
 * Rendered only while the Modal shows, so a hidden sheet (a form keeps
 * several mounted) neither listens to the keyboard nor runs its animated
 * style on every keyboard frame.
 */
function SheetScrim({
  onClose,
  dismissLabel,
  dismissRole,
  children,
}: {
  onClose: () => void
  dismissLabel: string
  dismissRole?: AccessibilityRole
  children: ReactNode
}) {
  const palette = usePalette()
  const keyboardLift = useSheetKeyboardLiftStyle()
  return (
    <Animated.View style={[styles.scrim, { backgroundColor: palette.scrim }, keyboardLift]}>
      <Pressable accessibilityLabel={dismissLabel} accessibilityRole={dismissRole} onPress={onClose} style={StyleSheet.absoluteFill} />
      {children}
    </Animated.View>
  )
}

/**
 * Keeps a sheet's focused field in view when the keyboard shortens the panel:
 * the panel then fits in the window above the keyboard, and a field low in a
 * long form would otherwise be scrolled out of the shorter view.
 */
function useFocusedFieldInView(ref: RefObject<ScrollViewInstance | null>) {
  const offset = useRef(0)
  const viewport = useRef(0)
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y
  }
  const onLayout = (event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height
    const shrank = height < viewport.current
    viewport.current = height
    const field = TextInput.State.currentlyFocusedInput()
    const content = ref.current?.getInnerViewRef()
    if (!shrank || !field || !content) return
    // Fails, and nothing scrolls, when the focused field isn't in this sheet.
    field.measureLayout(content, (_x, y, _width, fieldHeight) => {
      const margin = themeTokens.spacing[4]
      if (y + fieldHeight + margin > offset.current + height) ref.current?.scrollTo({ y: y + fieldHeight + margin - height })
      else if (y - margin < offset.current) ref.current?.scrollTo({ y: Math.max(0, y - margin) })
    }, () => {})
  }
  return { onScroll, onLayout }
}

/**
 * Web's `DrawerDialog` / `Sheet` at phone width: a bottom sheet with its title
 * and a close control on one line, scrolling content, and an optional footer.
 * Tapping the scrim closes it.
 */
export function Sheet({
  visible,
  onShow,
  title,
  closeLabel,
  onClose,
  footer,
  children,
  testID,
}: {
  onShow?: () => void
  visible: boolean
  title: string
  /** The close control's accessible name ("Close"). Without it there is no close button, only the scrim. */
  closeLabel?: string
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
  testID?: string
}) {
  const palette = usePalette()
  const panel = useSheetPanelStyle()
  const scroll = useRef<ScrollViewInstance>(null)
  const { onScroll, onLayout } = useFocusedFieldInView(scroll)
  return (
    <SheetModal onShow={onShow} dismissLabel={closeLabel ?? title} dismissRole="button" onClose={onClose} visible={visible}>
      <FullScreenSafeAreaView
        edges={['bottom']}
        style={[styles.sheet, styles.sheetTall, panel, { backgroundColor: palette.popover, borderColor: palette.border }, themeTokens.shadow.overlay]}
        testID={testID}
      >
        <View style={styles.titleRow}>
          <Text accessibilityRole="header" style={styles.title} variant="section">{title}</Text>
          {closeLabel ? <Button icon="x" label={closeLabel} onPress={onClose} size="icon" variant="ghost" /> : null}
        </View>
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          onLayout={onLayout}
          onScroll={onScroll}
          ref={scroll}
          scrollEventThrottle={16}
          style={styles.scroll}
        >
          {children}
        </ScrollView>
        {footer ? <View style={[styles.footer, { borderTopColor: palette.border }]}>{footer}</View> : null}
      </FullScreenSafeAreaView>
    </SheetModal>
  )
}

/**
 * `leading` is a decorative mark before the label (an account's `EntityMark size="sm"`); the label
 * stays the accessible name. `keywords` are other words a `searchable` sheet finds the option by.
 */
export type SheetOption<T extends string | number> = Readonly<{ value: T; label: string; meta?: string; destructive?: boolean; leading?: React.ReactNode; keywords?: readonly string[] }>

/** A list from this length on gets a search field. */
export const SEARCH_FROM = 9

export type OptionGroup<T extends string | number> = Readonly<{ label?: string; options: readonly SheetOption<T>[] }>

/**
 * The open state of web's Select / DropdownMenu at phone width: a bottom sheet
 * of hairline-separated rows.
 *
 * - `choice` (default) is a radio group: the current value in violet with a check.
 * - `menu` is a list of actions (an overflow menu): menu items, nothing selected.
 *
 * Pass `options`, or `groups` for labelled runs (web `SelectGroup` + `SelectLabel`).
 * With `searchable`, a list too long to read through gets a search field on top.
 * Choosing closes the sheet, then calls `onSelect`.
 */
export function OptionSheet<T extends string | number>({
  visible,
  title,
  onClose,
  dismissLabel,
  ...panel
}: OptionPanelProps<T> & {
  visible: boolean
  /** The scrim's accessible name; defaults to the title. */
  dismissLabel?: string
}) {
  return (
    <SheetModal dismissLabel={dismissLabel ?? title} onClose={onClose} visible={visible}>
      <OptionPanel {...panel} onClose={onClose} title={title} />
    </SheetModal>
  )
}

type OptionPanelProps<T extends string | number> = {
  title: string
  options?: readonly SheetOption<T>[]
  groups?: readonly OptionGroup<T>[]
  value?: T | null
  mode?: 'choice' | 'menu'
  searchable?: boolean
  onSelect: (value: T) => void
  onClose: () => void
  testID?: string
}

/** Rendered only while the Modal shows, so a sheet that opens again starts with an empty search. */
function OptionPanel<T extends string | number>({
  title,
  options,
  groups,
  value,
  mode = 'choice',
  searchable = false,
  onSelect,
  onClose,
  testID,
}: OptionPanelProps<T>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const panel = useSheetPanelStyle()
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const all: readonly OptionGroup<T>[] = groups ?? [{ options: options ?? [] }]
  const search = searchable && all.reduce((count, group) => count + group.options.length, 0) >= SEARCH_FROM
  const runs = search
    ? all
        .map((group) => ({ ...group, options: group.options.filter((option) => matchesSearch(query, [option.label, ...(option.keywords ?? [])])) }))
        .filter((group) => group.options.length > 0)
    : all
  const choice = mode === 'choice'
  const noMatches = search && runs.length === 0
  // iOS has no live regions, so the line below is read out for it.
  const announcement = noMatches ? t('reports.filters.noResults') : null
  useEffect(() => {
    if (announcement && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(announcement)
  }, [announcement])
  const searchLabel = t('reports.filters.searchPlaceholder', { label: title })
  return (
    <FullScreenSafeAreaView
      edges={['bottom']}
      style={[styles.sheet, search && styles.searchSheet, panel, { backgroundColor: palette.popover, borderColor: palette.border }, themeTokens.shadow.overlay]}
      testID={testID}
    >
      <Text accessibilityRole="header" style={styles.optionTitle} variant="section">{title}</Text>
      {search ? (
        <TextInput
          accessibilityLabel={searchLabel}
          autoCapitalize="none"
          autoCorrect={false}
          onBlur={() => setFocused(false)}
          onChangeText={setQuery}
          onFocus={() => setFocused(true)}
          placeholder={searchLabel}
          placeholderTextColor={palette.mutedForeground}
          returnKeyType="search"
          style={[styles.search, fieldFrame(palette, focused, false), { color: palette.foreground }]}
          value={query}
        />
      ) : null}
      {noMatches ? <Text accessibilityLiveRegion="polite" style={styles.noMatches} tone="muted" variant="meta">{t('reports.filters.noResults')}</Text> : null}
      <ScrollView accessibilityLabel={title} accessibilityRole={choice ? 'radiogroup' : 'menu'} keyboardShouldPersistTaps="handled" style={styles.scroll}>
        {runs.map((group, groupIndex) => (
          <Fragment key={group.label ?? groupIndex}>
            {group.label ? (
              <Text style={[styles.groupLabel, groupIndex > 0 && { borderTopWidth: 1, borderTopColor: palette.border }]} tone="muted" variant="label">
                {group.label}
              </Text>
            ) : null}
            {group.options.map((option, index) => {
              const selected = choice && value === option.value
              const ruled = index > 0 || (groupIndex > 0 && !group.label)
              return (
                <Pressable
                  accessibilityLabel={option.label}
                  accessibilityRole={choice ? 'radio' : 'menuitem'}
                  accessibilityState={choice ? { checked: selected, selected } : undefined}
                  key={String(option.value)}
                  onPress={() => { onClose(); onSelect(option.value) }}
                  style={({ pressed }) => [
                    styles.option,
                    ruled && { borderTopWidth: 1, borderTopColor: palette.border },
                    pressed && { backgroundColor: palette.muted },
                  ]}
                >
                  {option.leading}
                  <View style={styles.optionText}>
                    <Text numberOfLines={1} tone={option.destructive ? 'destructive' : selected ? 'primary' : 'default'} variant={selected ? 'bodyStrong' : 'body'}>
                      {option.label}
                    </Text>
                    {option.meta ? <Text tone="muted" variant="meta">{option.meta}</Text> : null}
                  </View>
                  {selected ? <Icon color={palette.primary} name="check" /> : null}
                </Pressable>
              )
            })}
          </Fragment>
        ))}
      </ScrollView>
    </FullScreenSafeAreaView>
  )
}

const styles = StyleSheet.create({
  // Fills the modal; the panel rests on its bottom edge, or on the keyboard (`paddingBottom`).
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '75%',
    borderTopWidth: 1,
    borderTopLeftRadius: themeTokens.radius.xl,
    borderTopRightRadius: themeTokens.radius.xl,
    paddingTop: themeTokens.spacing[4],
    paddingHorizontal: themeTokens.layout.screenPadding,
  },
  sheetTall: { maxHeight: '85%', paddingTop: themeTokens.spacing[3] },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  title: { flexShrink: 1 },
  // Searched, the sheet keeps its height, so the field stays put while the list gets shorter.
  searchSheet: { height: '75%' },
  search: {
    ...textStyles.input,
    minHeight: themeTokens.touchTarget.minimum,
    borderRadius: themeTokens.radius.md,
    paddingHorizontal: themeTokens.layout.fieldInset,
    paddingVertical: themeTokens.spacing[2],
    marginBottom: themeTokens.spacing[2],
  },
  noMatches: { paddingVertical: themeTokens.spacing[3] },
  optionTitle: { paddingBottom: themeTokens.spacing[2] },
  scroll: { flexGrow: 0 },
  body: { gap: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  footer: { borderTopWidth: 1, paddingVertical: themeTokens.spacing[3], gap: themeTokens.spacing[2] },
  groupLabel: { paddingTop: themeTokens.spacing[3], paddingBottom: themeTokens.spacing[1] },
  option: {
    minHeight: themeTokens.touchTarget.minimum + 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[3],
    paddingVertical: themeTokens.spacing[3],
  },
  optionText: { flex: 1, gap: 2 },
})
