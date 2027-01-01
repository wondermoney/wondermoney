import type { Ref } from 'react'
import { Text as RNText, type TextInstance, type TextProps as RNTextProps, type TextStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'
import type { TypeRole } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

import { useWholeWords } from './use-whole-words'

type Role = TypeRole

/**
 * Semantic colour roles a piece of text may take. Deliberately not the whole
 * palette: an amount is `default`, a status is `destructive`/`success`/etc.,
 * and there is no role for "green because it is a positive number" because
 * that is not a thing this system does (`DESIGN.md`'s Do's and Don'ts).
 */
type Tone = 'default' | 'muted' | 'primary' | 'destructive' | 'warning' | 'info' | 'success' | 'onPrimary' | 'onFill'

export type TextProps = RNTextProps & {
  variant?: Role
  tone?: Tone
  /** Right-align a figure so decimal points stack down a column. */
  align?: TextStyle['textAlign']
  ref?: Ref<TextInstance>
}

/**
 * Keeps a figure on one line. It still grows with the system font size, and
 * shrinks only when its column can't hold it: "€252,417.8 / 7" on two lines
 * reads as another number. React Native 0.88 ignores `minimumFontScale`, so it
 * shrinks as far as the column needs: a small amount is better than a cut one.
 */
export const FIGURE_FIT = { adjustsFontSizeToFit: true, minimumFontScale: 0.5, numberOfLines: 1 } as const

const FIGURE_ROLES: ReadonlySet<Role> = new Set<Role>(['display', 'figure', 'stat', 'amountLarge', 'amountBase', 'amount', 'amountSmall'])

/** Section headings, and the welcome and sign-in titles. Page titles have `useTitleFit`. */
const HEADING_ROLES: ReadonlySet<Role | undefined> = new Set<Role>(['heading', 'section', 'welcome'])

// The spaces a line can't break at, which Intl puts inside a figure.
const NBSP = '[\\u00a0\\u202f]'
const SIGN = '[+\\-\\u2212]?'
// A symbol ("€", "US$", French "$US") touches the digits or not; letters ("CHF", "Mln") are always apart from them.
const SYMBOL = '(?:\\p{L}{0,3}\\p{Sc}|\\p{Sc}\\p{L}{2})'
const UNIT = `(?:${NBSP}?${SYMBOL}|${NBSP}\\p{L}{1,4}\\.?)`
// Digits with their separators, or the dots that stand for them in privacy mode.
const DIGITS = "(?:\\d+(?:[.,'\\u2019\\u00a0\\u202f]\\d+)*|\\u2022+)"
const SINGLE_FIGURE = new RegExp(`^${SIGN}(?:(?:${SYMBOL}|\\p{L}{2,4}\\.?${NBSP})${NBSP}?${SIGN})?${DIGITS}[KMBT]?(?:${NBSP}?%|${UNIT}{0,2})$`, 'u')

/**
 * One number and nothing else: a sign, a currency, digits with their separators, a percent sign.
 * A setup key, an account number or "277 months" is text, which wraps and keeps its size.
 */
const isSingleFigure = (children: unknown): boolean =>
  typeof children === 'number' || (typeof children === 'string' && SINGLE_FIGURE.test(children))

/**
 * The only `Text` screens should reach for.
 *
 * Before this existed, 23 distinct literal `fontSize` values were spread across
 * the app and each one carried its own hand-picked `lineHeight`, `fontWeight`
 * and `fontFamily` — which is how a page title ended up rendered five different
 * ways. Passing a role instead of four properties makes the scale the only way
 * to size text, and makes an off-scale size a visible act rather than a typo.
 *
 * `allowFontScaling` defaults on and is not overridable to `false` here: the
 * system requires that long `pt`/`es` strings and a 200% type scale reflow.
 * The exception is a single number in a mono role, which can't reflow: see
 * `FIGURE_FIT`.
 */
export function Text(props: TextProps) {
  const { variant, children } = props
  return HEADING_ROLES.has(variant) && typeof children === 'string' ? <HeadingText {...props} heading={children} /> : <PlainText {...props} />
}

/** A heading's words are wide with larger text, so it gets smaller before one breaks. */
function HeadingText({ heading, style, ...props }: TextProps & { heading: string }) {
  const whole = useWholeWords(heading, props.variant ?? 'body', themeTokens.layout.screenPadding * 2)
  return <PlainText onTextLayout={whole.onTextLayout} {...props} style={[whole.style, style]} />
}

function PlainText({ variant = 'body', tone = 'default', align, style, ...rest }: TextProps) {
  const palette = usePalette()
  const scale = themeTokens.typography.scale[variant]

  const color = {
    default: palette.foreground,
    muted: palette.mutedForeground,
    primary: palette.primary,
    destructive: palette.destructiveText,
    warning: palette.warningText,
    info: palette.infoText,
    success: palette.successText,
    onPrimary: palette.primaryForeground,
    onFill: palette.background,
  }[tone]

  return (
    <RNText
      allowFontScaling
      {...(FIGURE_ROLES.has(variant) && isSingleFigure(rest.children) ? FIGURE_FIT : null)}
      {...rest}
      style={[
        {
          fontFamily: scale.fontFamily,
          fontSize: scale.fontSize,
          lineHeight: scale.lineHeight,
          letterSpacing: scale.letterSpacing,
          fontWeight: scale.fontWeight as TextStyle['fontWeight'],
          color,
        },
        align ? { textAlign: align } : null,
        style,
      ]}
    />
  )
}
