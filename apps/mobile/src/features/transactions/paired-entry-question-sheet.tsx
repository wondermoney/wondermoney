import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import type { PairedEntryQuestion } from '@/lib/api/paired-entry-question'
import { formatNumberInput, parseAmountInput } from '@/lib/formatters/decimal-input'
import { themeTokens } from '@/theme/tokens'

import { TextField } from './form-field'
import type { PairedEntryReply } from './paired-entry-choice'

/** The question when the entry is in another currency: only the person knows what arrived. */
export function PairedEntryQuestionSheet({ description, question, onAnswer, onClose }: {
  description: string
  question: PairedEntryQuestion
  onAnswer: (reply: PairedEntryReply) => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const { entryCurrency, suggestedAmount } = question
  const [received, setReceived] = useState(() => suggestedAmount === undefined ? '' : formatNumberInput(suggestedAmount, i18n.language))
  const amount = Number(parseAmountInput(received, i18n.language, entryCurrency))
  const invalid = !(amount > 0)
  return (
    <Sheet visible closeLabel={t('common.cancel')} title={t('transactions.transfer.changed.updateTitle')} onClose={onClose}>
      <View style={{ gap: themeTokens.spacing[4] }}>
        <Text tone="muted">{description}</Text>
        <TextField
          label={`${t('transactions.transfer.received')} (${entryCurrency})`}
          hint={suggestedAmount === undefined ? t('transactions.transfer.noRate') : null}
          keyboardType="decimal-pad"
          value={received}
          onChangeText={setReceived}
        />
        <Button
          block
          label={t('transactions.transfer.changed.update')}
          disabled={invalid}
          onPress={() => { if (!invalid) onAnswer({ pairedEntry: 'update', pairedEntryAmount: amount, pairedEntryQuestion: question.question }) }}
        />
        <Button block label={t('transactions.transfer.keep')} variant="secondary" onPress={() => onAnswer({ pairedEntry: 'keep', pairedEntryQuestion: question.question })} />
      </View>
    </Sheet>
  )
}
