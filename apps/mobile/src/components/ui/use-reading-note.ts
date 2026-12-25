import { useTranslation } from 'react-i18next'
import type { TextInputProps } from 'react-native'

import { loneStopThousands } from '@/lib/formatters/decimal-input'

type TypedField = Pick<TextInputProps, 'value' | 'keyboardType' | 'inputMode'>

/** Fields that take text, a code or a whole number are never read as an amount. */
const takesDecimals = ({ keyboardType, inputMode }: TypedField) =>
  inputMode === 'decimal' || (inputMode === undefined && keyboardType !== undefined && keyboardType !== 'default' && keyboardType !== 'number-pad')

/**
 * The quiet line under a number field while it holds "1.500" in a language that writes decimals
 * with a comma: it is read as 1500, and someone who meant one and a half can't tell otherwise.
 * `null` for anything with one plain reading. Every field that takes a decimal shows it.
 */
export function useReadingNote(field: TypedField): string | null {
  const { t, i18n } = useTranslation()
  if (!takesDecimals(field)) return null
  const amount = loneStopThousands(field.value ?? '', i18n.language)
  return amount === null ? null : t('common.readAsThousands', { amount })
}
