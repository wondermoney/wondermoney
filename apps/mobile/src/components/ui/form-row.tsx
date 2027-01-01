import { Children, isValidElement, useRef, useState } from 'react'
import { Pressable, StyleSheet, TextInput, useWindowDimensions, View, type TextInputInstance, type TextInputProps } from 'react-native'

import { rowFocus } from '@/components/ui/field-frame'
import { PasswordVisibilityToggle } from '@/components/ui/password-visibility-toggle'
import { OptionSheet, type SheetOption } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { longestWordWidth, textWidth } from '@/components/ui/text-width'
import { Toggle } from './toggle'
import { useFieldDrag } from './use-field-drag'
import { useReadingNote } from './use-reading-note'
import { useWholeWords } from './use-whole-words'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

/** A form row's minimum height: the label and value on one 56pt line. */
export const FORM_ROW_HEIGHT = 56

/** The caret after the last letter. */
const CARET = themeTokens.spacing[1]
/** What a password's eye takes beside its field: the target and the gap, less the overlap of the two. */
const TOGGLE = themeTokens.touchTarget.minimum + themeTokens.spacing[4] - themeTokens.spacing[3]

/**
 * A run of form rows in one subtle rounded container, hairlines between the
 * rows. The container is the only box; rows inside it never draw their own.
 */
export function FormGroup({ children, testID }: { children: React.ReactNode; testID?: string }) {
  const palette = usePalette()
  const rows = Children.toArray(children).filter(isValidElement)
  return (
    <View style={[styles.group, { borderColor: palette.border }]} testID={testID}>
      {rows.map((row, index) => (
        <View key={row.key ?? index} style={index > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : null}>
          {row}
        </View>
      ))}
    </View>
  )
}

/** The muted or destructive line under a row: a hint, a search status, an error. */
export function FormRowNote({ children, tone = 'muted', alert = false, live = alert }: { children: string; tone?: 'muted' | 'destructive'; alert?: boolean; /** Read out when it appears. */ live?: boolean }) {
  return (
    <Text accessibilityLiveRegion={live ? 'polite' : undefined} accessibilityRole={alert ? 'alert' : undefined} style={styles.note} tone={tone} variant="meta">
      {children}
    </Text>
  )
}

/** What a row takes beside its label on a page: the page's edges, the group's border and the row's insets. */
const ROW_INSET = (themeTokens.layout.screenPadding + 1 + themeTokens.layout.fieldInset) * 2
/** The switch at a row's end, with the gap before it. */
const SWITCH = 51 + themeTokens.spacing[4]
/** How much of the row a label may take beside a value. */
const LABEL_SHARE = 0.66

/**
 * A row's label. With larger text a word wider than the label's share takes the whole line, and the
 * value goes below. Only a word wider than that line makes the label smaller.
 */
function RowLabel({ label, error, stacked = false }: { label: string; error: boolean; stacked?: boolean }) {
  const { fontScale, width } = useWindowDimensions()
  const whole = useWholeWords(label, 'body', ROW_INSET)
  const alone = fontScale > 1 && longestWordWidth(label, 'body', fontScale) > (width - ROW_INSET) * LABEL_SHARE
  return (
    <Text onTextLayout={whole.onTextLayout} style={[stacked ? null : styles.label, alone && styles.labelAlone, whole.style]} tone={error ? 'destructive' : 'default'} variant="body">
      {label}
    </Text>
  )
}

export type FormRowProps = {
  /** The row's name, left, body in foreground ("Category"). */
  label: string
  /** The current value, right. `null` or empty shows `placeholder` in muted ink. */
  value?: string | null
  /** "Choose", "None", "Today". */
  placeholder?: string
  onPress: () => void
  /** The accessible name's first half when it should differ from the visible label ("Category (optional)"). */
  accessibilityLabel?: string
  disabled?: boolean
  /** A destructive message under the row; it also marks the label. */
  error?: string | null
  /** A muted line under the row. */
  hint?: string | null
  expanded?: boolean
  /** A decorative mark before the value (the chosen account's `EntityMark size="sm"`). */
  valueLeading?: React.ReactNode
  testID?: string
}

/**
 * One form field as a row: the label on the left, the value on the right,
 * 56pt tall. Tapping it opens the sheet or picker that changes it. The
 * accessible name is "Label, value" so the row reads as one control. A value that
 * would break inside a word beside the label goes below it.
 */
export function FormRow({ label, value, placeholder, onPress, accessibilityLabel, disabled = false, error, hint, expanded, valueLeading, testID }: FormRowProps) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  const { fontScale } = useWindowDimensions()
  const shown = value ? value : placeholder ?? ''
  // One word can't wrap, and larger text leaves less than a word beside a long label. At the normal size
  // a value of several words takes a second line there.
  const goesBelow = fontScale > 1 || !/\s/.test(shown)
  return (
    <View>
      <Pressable
        accessibilityLabel={`${accessibilityLabel ?? label}, ${shown}`}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded }}
        disabled={disabled}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          goesBelow && styles.wrapping,
          focused && rowFocus(palette, Boolean(error)),
          pressed && { backgroundColor: palette.muted },
          disabled && styles.disabled,
        ]}
        testID={testID}
      >
        <RowLabel error={Boolean(error)} label={label} />
        {value && valueLeading ? (
          <View style={[styles.valueGroup, goesBelow && styles.whole]}>
            {valueLeading}
            <Text numberOfLines={2} style={styles.valueBeside} tone="default" variant="input">
              {shown}
            </Text>
          </View>
        ) : (
          <Text numberOfLines={2} style={[styles.value, goesBelow && styles.whole]} tone={value ? 'default' : 'muted'} variant="input">
            {shown}
          </Text>
        )}
      </Pressable>
      {error ? <FormRowNote alert tone="destructive">{error}</FormRowNote> : hint ? <FormRowNote>{hint}</FormRowNote> : null}
    </View>
  )
}

/**
 * A `FormRow` that opens an `OptionSheet` of choices. Same contract as the
 * older `SelectField`: options in, the chosen value out.
 */
export function FormSelectRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
  placeholder,
  sheetTitle,
  searchable,
  ...row
}: Omit<FormRowProps, 'value' | 'onPress' | 'expanded'> & {
  options: readonly SheetOption<T>[]
  value: T | null
  onChange: (value: T) => void
  placeholder: string
  /** The sheet's title; defaults to the label. */
  sheetTitle?: string
  /** A long list gets a search field. */
  searchable?: boolean
}) {
  const [open, setOpen] = useState(false)
  const current = options.find((option) => option.value === value) ?? null
  return (
    <>
      <FormRow {...row} expanded={open} label={label} onPress={() => setOpen(true)} placeholder={placeholder} value={current?.label ?? null} valueLeading={current?.leading} />
      <OptionSheet onClose={() => setOpen(false)} onSelect={onChange} options={options} searchable={searchable} title={sheetTitle ?? label} value={value} visible={open} />
    </>
  )
}

/**
 * A row the person types into: the label on the left, the text right-aligned
 * on the right. `multiline` (a note) puts the label above a growing field.
 * Tapping anywhere on the row focuses the input. With larger text, a field that leaves no room
 * for what is in it beside the label goes below it, as wide as the row.
 *
 * On Android the field is as wide as its text, at the row's right edge, so a
 * drag that starts on it scrolls the form (`useFieldDrag`).
 */
export function FormTextRow({
  label,
  accessibilityLabel,
  error,
  hint,
  multiline = false,
  editable = true,
  testID,
  secureTextEntry,
  ...input
}: Omit<TextInputProps, 'style' | 'accessibilityLabel'> & {
  label: string
  /** The input's accessible name when it should differ from the visible label. */
  accessibilityLabel?: string
  error?: string | null
  hint?: string | null
  testID?: string
}) {
  const palette = usePalette()
  const ref = useRef<TextInputInstance>(null)
  const [focused, setFocused] = useState(false)
  // A password row (`secureTextEntry`) ends with the eye, so the person can
  // check what they typed.
  const [revealed, setRevealed] = useState(false)
  const readingNote = useReadingNote(input)
  const { fontScale } = useWindowDimensions()
  const largerText = fontScale > 1 && !multiline
  const shown = input.value || (input.placeholder ?? '')
  const withToggle = Boolean(secureTextEntry) && !multiline
  // What the field needs to show its text, up to the row's width. A row without that much room beside
  // the label wraps. At the normal size it takes what the label leaves. Both are a `width`, as React Native
  // keeps the first `flexBasis` (or `flex: 1`) it had, whatever the person types or the text size becomes.
  const needed = Math.max(themeTokens.touchTarget.minimum, Math.ceil(textWidth(shown, 'input', fontScale)) + CARET) + (withToggle ? TOGGLE : 0)
  const room = multiline ? null : [styles.whole, { width: largerText ? needed : 0 }]
  const drag = useFieldDrag({ enabled: !multiline, focused, masked: Boolean(secureTextEntry && input.value) })
  const field = (
    <TextInput
      ref={ref}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !editable }}
      editable={editable}
      // Without it iOS drops the words that do not fit, with no sign of them. Android's field can't show dots.
      lineBreakModeIOS={multiline ? undefined : 'tail'}
      multiline={multiline}
      placeholderTextColor={palette.mutedForeground}
      secureTextEntry={secureTextEntry ? !revealed : secureTextEntry}
      testID={testID}
      {...input}
      onBlur={(event) => { setFocused(false); input.onBlur?.(event) }}
      onFocus={(event) => { setFocused(true); input.onFocus?.(event) }}
      onLayout={(event) => { drag.onTakenLayout(event); input.onLayout?.(event) }}
      style={[
        styles.input,
        multiline ? styles.multiline : drag.fitted ? styles.fitted : styles.inline,
        !drag.android && !withToggle && room,
        drag.fitted && !input.value && !input.placeholder && styles.empty,
        { color: palette.foreground },
      ]}
    />
  )
  const typed = drag.android ? (
    <View
      // Kept as a native view: dropped and added again as the field gets focus, it would take the focus away.
      collapsable={false}
      onLayout={drag.onRoomLayout}
      pointerEvents={drag.pointerEvents}
      style={[styles.slot, !withToggle && room]}
      testID={testID ? `${testID}-slot` : undefined}
    >
      {field}
    </View>
  ) : field
  return (
    <View>
      <Pressable
        accessible={false}
        disabled={!editable}
        onPress={() => ref.current?.focus()}
        style={[
          multiline ? styles.stacked : styles.row,
          largerText && styles.wrapping,
          largerText && withToggle && styles.eyeInset,
          focused && rowFocus(palette, Boolean(error)),
          !editable && styles.disabled,
        ]}
      >
        <RowLabel error={Boolean(error)} label={label} stacked={multiline} />
        {withToggle ? (
          // Together, so that the eye never goes below without its field.
          <View style={[styles.secure, room, largerText && styles.secureInside]} testID={testID ? `${testID}-secure` : undefined}>
            {typed}
            <PasswordVisibilityToggle
              disabled={!editable}
              onToggle={() => setRevealed((current) => !current)}
              style={styles.secureToggle}
              visible={revealed}
            />
          </View>
        ) : typed}
      </Pressable>
      {readingNote ? <FormRowNote live>{readingNote}</FormRowNote> : null}
      {error ? <FormRowNote alert tone="destructive">{error}</FormRowNote> : hint ? <FormRowNote>{hint}</FormRowNote> : null}
    </View>
  )
}

/**
 * A yes/no field as a form row: the label (and an optional muted line) on the
 * left, the native switch on the right, 56pt, inside a `FormGroup` like the
 * other rows. The switch carries the accessible name ("label" unless
 * `accessibilityLabel` says otherwise), role `switch`, and its checked and
 * disabled state; tapping anywhere else on the row toggles it too, and the
 * row draws the focus ring while the switch has keyboard focus.
 */
export function FormSwitchRow({ label, hint, value, onValueChange, disabled = false, accessibilityLabel, accessibilityHint, testID }: {
  label: string
  /** A muted line under the label. */
  hint?: string | null
  value: boolean
  onValueChange: (next: boolean) => void
  disabled?: boolean
  /** The switch's accessible name when it should differ from the visible label. */
  accessibilityLabel?: string
  accessibilityHint?: string
  /** Set on the switch. */
  testID?: string
}) {
  const palette = usePalette()
  const whole = useWholeWords(label, 'body', ROW_INSET + SWITCH)
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessible={false}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={({ pressed }) => [
        styles.row,
        focused && rowFocus(palette),
        pressed && { backgroundColor: palette.muted },
        disabled && styles.disabled,
      ]}
    >
      <View style={styles.switchCopy}>
        <Text onTextLayout={whole.onTextLayout} style={whole.style} variant="body">{label}</Text>
        {hint ? <Text tone="muted" variant="meta">{hint}</Text> : null}
      </View>
      <Toggle
        accessibilityHint={accessibilityHint}
        accessibilityLabel={accessibilityLabel ?? label}
        disabled={disabled}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        onValueChange={onValueChange}
        testID={testID}
        value={value}
      />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  group: { borderWidth: 1, borderRadius: themeTokens.radius.xl, overflow: 'hidden' },
  row: {
    minHeight: FORM_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[4],
    paddingHorizontal: themeTokens.layout.fieldInset,
    paddingVertical: themeTokens.spacing[2],
  },
  stacked: { minHeight: FORM_ROW_HEIGHT, gap: themeTokens.spacing[1], paddingHorizontal: themeTokens.layout.fieldInset, paddingVertical: themeTokens.spacing[3] },
  // The label never truncates: it keeps its natural width (wrapping only past
  // two thirds of the row). The value beside it wraps to a second line; an
  // input shrinks.
  label: { flexShrink: 0, maxWidth: `${LABEL_SHARE * 100}%` },
  labelAlone: { maxWidth: '100%' },
  // What the label leaves, as `flex: 1` gives it. But React Native keeps the first `flex: 1` or `flexBasis` a view had:
  // when the text size went down, the value kept its room from `whole` and ran out of the row.
  value: { flexGrow: 1, width: 0, minWidth: 0, textAlign: 'right' },
  wrapping: { flexWrap: 'wrap', alignContent: 'center', rowGap: themeTokens.spacing[1] },
  // As wide as its text, up to the row. It must not shrink: on Android a text that can stays beside the label.
  whole: { flex: 0, flexGrow: 1, flexShrink: 0, flexBasis: 'auto', width: 'auto', maxWidth: '100%' },
  valueGroup: { flexGrow: 1, width: 0, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: themeTokens.spacing[2] },
  valueBeside: { flexShrink: 1, textAlign: 'right' },
  input: { ...textStyles.input, padding: 0 },
  inline: { flex: 1, minWidth: 0, minHeight: themeTokens.touchTarget.minimum, textAlign: 'right' },
  slot: { flex: 1, minWidth: 0, flexDirection: 'row', justifyContent: 'flex-end' },
  // Never without a width: when the last letter goes, the phone fits the field to nothing before `empty` applies,
  // and Android takes the focus from a view that has no width.
  fitted: { flexShrink: 1, minWidth: 1, minHeight: themeTokens.touchTarget.minimum, textAlign: 'left' },
  // Room to hold a finger on to paste. The caret waits at its left: with padding there Android does not offer to
  // paste, and right-aligned on focus it takes the offer away again.
  empty: { minWidth: themeTokens.touchTarget.minimum },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  switchCopy: { flex: 1, minWidth: 0, gap: themeTokens.spacing[1] },
  // The 44pt target sits flush with the row's edge: the glyph lines up with
  // the 16pt inset, and the gap before it is the row's 16 less the target's
  // own 12pt of padding. The view around both reaches into the inset, as Android
  // gives a control no touches outside its parent.
  secure: { alignSelf: 'stretch', flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[4], marginRight: -themeTokens.spacing[3] },
  // Where the row can wrap, its own inset makes that room instead: the field's limit, the row's width, leaves out a margin.
  eyeInset: { paddingRight: themeTokens.layout.fieldInset - themeTokens.spacing[3] },
  secureInside: { marginRight: 0 },
  secureToggle: { marginLeft: -themeTokens.spacing[3] },
  note: { paddingHorizontal: themeTokens.layout.fieldInset, paddingBottom: themeTokens.spacing[3] },
  disabled: { opacity: 0.5 },
})
