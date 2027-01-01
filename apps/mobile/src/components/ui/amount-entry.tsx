import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native'

import { expressionKeyboard, signedNumberKeyboard } from '@/components/ui/expression-keyboard'
import { Text } from '@/components/ui/text'
import { useFieldDrag } from '@/components/ui/use-field-drag'
import { useReadingNote } from '@/components/ui/use-reading-note'
import { amountExpressionResult, formatNumberInput } from '@/lib/formatters/decimal-input'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

/** A typed sum and the figure it settled to. */
export type SettledSum = Readonly<{ sum: string; figure: string }>
/** What `useState<SettledSum | null>(null)` returns. */
export type SettledSumState = readonly [SettledSum | null, (next: SettledSum | null) => void]

/**
 * The amount a flow is about, entered big and centred: Geist Mono at the
 * display size, the currency symbol muted on whichever side the locale puts
 * it. Tapping anywhere on the block focuses a decimal keypad.
 *
 * Strings in, strings out, as typed (digits and separators only): the caller
 * parses in the app's language with `@/lib/formatters/decimal-input`
 * ("1.234,56" in pt and es). An empty value shows a muted `0`.
 *
 * With `allowExpressions` the field also takes a small arithmetic expression
 * ("12,40+3,15"), the keyboard offers the operators, and leaving the field
 * settles it to its result, in the decimals of `currency`. When the currency
 * changes while the field still holds that result, the sum is worked out again.
 * A plain number behaves exactly as before. A screen that takes the field away
 * and brings it back keeps that sum for it, in state of its own.
 */
export function AmountEntry({
  value,
  onChangeText,
  currency,
  locale,
  accessibilityLabel,
  caption,
  error,
  editable = true,
  autoFocus = false,
  allowExpressions = false,
  signed = false,
  settledSumState,
  testID,
}: {
  value: string
  onChangeText: (value: string) => void
  /** ISO code; `null` shows no symbol (no currency chosen yet). */
  currency: string | null
  locale: string
  /** The input's name ("Amount"). */
  accessibilityLabel: string
  /** A muted line under the figure ("Opening balance"). */
  caption?: string
  error?: string | null
  editable?: boolean
  autoFocus?: boolean
  /** Accept a small arithmetic expression and settle it on blur. */
  allowExpressions?: boolean
  /** Accept a number below zero, with a keyboard that has the minus. */
  signed?: boolean
  /** Where the settled sum is kept, when the value outlives this field (a review step). */
  settledSumState?: SettledSumState
  testID?: string
}) {
  const palette = usePalette()
  const { t } = useTranslation()
  const ref = useRef<TextInputInstance>(null)
  const [focused, setFocused] = useState(false)
  // The figure grows with its text until it has the whole width.
  const drag = useFieldDrag({ focused })
  const symbol = currency ? currencySymbol(currency, locale) : null
  const expressionResult = allowExpressions ? amountExpressionResult(value, locale, currency) : null
  const hint = expressionResult === null ? null : formatNumberInput(expressionResult, locale)
  const readingNote = useReadingNote({ value, ...DECIMAL_KEYBOARD })
  // The sum behind the figure in the field, until something else is typed.
  const ownState = useState<SettledSum | null>(null)
  const [settledSum, setSettledSum] = settledSumState ?? ownState
  const settle = () => {
    if (hint === null) return
    setSettledSum({ sum: value, figure: hint })
    onChangeText(hint)
  }
  useEffect(() => {
    if (!settledSum || value !== settledSum.figure) return
    const again = amountExpressionResult(settledSum.sum, locale, currency)
    if (again === null) return
    const figure = formatNumberInput(again, locale)
    if (figure === settledSum.figure) return
    setSettledSum({ sum: settledSum.sum, figure })
    onChangeText(figure)
  }, [currency, locale, onChangeText, setSettledSum, settledSum, value])
  const field = (
    <TextInput
      ref={ref}
      accessibilityHint={caption}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !editable }}
      autoFocus={autoFocus}
      editable={editable}
      {...(allowExpressions ? expressionKeyboard : signed ? signedNumberKeyboard : DECIMAL_KEYBOARD)}
      maxLength={allowExpressions ? 64 : 16}
      onBlur={() => {
        setFocused(false)
        settle()
      }}
      onChangeText={(text) => {
        setSettledSum(null)
        onChangeText(
          allowExpressions
            ? text.replace(/[^\d.,+\-*/() ]/g, '')
            : text.replace(signed ? /[^\d.,\-\u2212]/g : /[^\d.,]/g, ''),
        )
      }}
      onFocus={() => setFocused(true)}
      placeholder="0"
      placeholderTextColor={palette.mutedForeground}
      selectionColor={palette.primary}
      style={[styles.input, drag.fitted ? styles.fitted : styles.centered, { color: error ? palette.destructiveText : palette.foreground }]}
      testID={testID}
      value={value}
    />
  )
  const symbolText = symbol ? (
    <Text accessible={false} style={styles.symbol} tone="muted" variant="display">
      {symbol.text}
    </Text>
  ) : null
  return (
    <View onLayout={drag.onRoomLayout} style={styles.block} testID={testID ? `${testID}-room` : undefined}>
      <Pressable
        accessible={false}
        disabled={!editable}
        onLayout={drag.onTakenLayout}
        onPress={() => ref.current?.focus()}
        style={[styles.figure, focused && { borderColor: palette.ring }, !editable && styles.disabled]}
        testID={testID ? `${testID}-figure` : undefined}
      >
        {symbol?.before ? symbolText : null}
        {drag.android ? (
          <View collapsable={false} pointerEvents={drag.pointerEvents} style={styles.slot} testID={testID ? `${testID}-slot` : undefined}>
            {field}
          </View>
        ) : field}
        {symbol && !symbol.before ? symbolText : null}
      </Pressable>
      {hint ? (
        <Text
          accessibilityLabel={t('common.expressionResult', { amount: hint })}
          accessibilityLiveRegion="polite"
          align="center"
          tone="muted"
          variant="meta"
        >
          = {hint}
        </Text>
      ) : null}
      {readingNote ? <Text accessibilityLiveRegion="polite" align="center" tone="muted" variant="meta">{readingNote}</Text> : null}
      {caption ? (
        <Text align="center" tone="muted" variant="meta">
          {caption}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" align="center" tone="destructive" variant="meta">
          {error}
        </Text>
      ) : null}
    </View>
  )
}

/** The locale's symbol for a currency and which side of the number it sits on. */
function currencySymbol(currency: string, locale: string): { text: string; before: boolean } {
  try {
    const formatted = formatNumber(1, locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    const digit = formatted.search(/\d/)
    const text = formatted.replace(/[\d.,\s  ]/g, '')
    if (!text) return { text: currency, before: false }
    return { text, before: formatted.indexOf(text) < digit }
  } catch {
    return { text: currency, before: false }
  }
}

const DECIMAL_KEYBOARD = { keyboardType: 'decimal-pad' } as const

const styles = StyleSheet.create({
  block: { alignItems: 'center', gap: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[6] },
  figure: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: themeTokens.spacing[2],
    minHeight: textStyles.display.lineHeight + themeTokens.spacing[2],
    paddingHorizontal: themeTokens.spacing[3],
    // A transparent border reserves the focus ring's room, so focus doesn't shift the figure.
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: themeTokens.radius.xl,
    maxWidth: '100%',
  },
  symbol: { flexShrink: 0 },
  input: { ...textStyles.display, padding: 0, flexShrink: 1 },
  centered: { minWidth: 40, textAlign: 'center' },
  slot: { flexShrink: 1, minWidth: 0, flexDirection: 'row' },
  // Centred text would keep a drag that starts on it from scrolling the form (`useFieldDrag`), and so would
  // an empty field lower than the font's own line (1.3 times its size): Android gives `lineHeight` to text only.
  // It keeps a width, as a view without one loses the focus.
  fitted: { minWidth: 1, textAlign: 'left', lineHeight: textStyles.display.lineHeight + themeTokens.spacing[1], includeFontPadding: false },
  disabled: { opacity: 0.5 },
})
