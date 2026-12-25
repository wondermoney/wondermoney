import { Platform, type TextInputProps } from 'react-native'

/**
 * The keyboard of an amount field that takes a sum ("12.40+3.15", "100/3", "-5").
 *
 * iOS has a keyboard for it. Android has not: it ignores `numbers-and-punctuation` and opens on
 * letters, and its number keyboards have no `+`, `/` or `*`. Its telephone keyboard opens on the
 * digits, `.` and `-`, and has `+ / * ( ) ,` behind its `*#` key (Gboard 15.1); every locale reads
 * "12.40" as 12.40. `autoComplete` is off so that a telephone number is not offered.
 */
export const expressionKeyboard: Pick<TextInputProps, 'autoComplete' | 'keyboardType'> = Platform.select({
  android: { autoComplete: 'off', keyboardType: 'phone-pad' } as const,
  default: { keyboardType: 'numbers-and-punctuation' } as const,
})

/**
 * The same for a split's line, which also takes a share ("25%"). No Android number keyboard has
 * `%`, so this is the text one with a row of digits on top; `%` and the operators are behind its
 * `?123` key.
 */
export const expressionOrPercentKeyboard: Pick<TextInputProps, 'autoComplete' | 'keyboardType'> = Platform.select({
  android: { autoComplete: 'off', keyboardType: 'visible-password' } as const,
  default: { keyboardType: 'numbers-and-punctuation' } as const,
})

/**
 * One number that can be negative ("-15,5"), or a typed date ("2026-12-25"). Android's number
 * keyboard has the digits, `-`, `,` and `.` on one page; iOS's has no `-`.
 */
export const signedNumberKeyboard: Pick<TextInputProps, 'keyboardType'> = Platform.select({
  android: { keyboardType: 'numeric' } as const,
  default: { keyboardType: 'numbers-and-punctuation' } as const,
})
