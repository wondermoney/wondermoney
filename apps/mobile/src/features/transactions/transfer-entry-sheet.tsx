import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormSwitchRow } from '@/components/ui/form-row'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { formatNumberInput, parseAmountInput } from '@/lib/formatters/decimal-input'
import { themeTokens } from '@/theme/tokens'

import { FormNotice, TextField } from './form-field'
import type { TransferEditDraft, TransferPreview } from './transactions-contract'

/** Why no incoming transaction is offered. */
const NOTES = {
  bank: 'transactions.transfer.bankNote',
  note: 'transactions.transfer.noteOnly',
  review: 'transactions.reviewResult.ambiguous',
  unavailable: 'transactions.transfer.noteOnly',
} as const

export function TransferEntrySheet({ draft, preview, pending, refusal, onClose, onSubmit }: {
  draft: TransferEditDraft
  preview: TransferPreview | { kind: 'note' }
  pending: boolean
  /** Why the destination was refused when it was saved. */
  refusal?: string | null
  onClose: () => void
  onSubmit: (draft: TransferEditDraft) => void
}) {
  const { t, i18n } = useTranslation()
  const [add, setAdd] = useState(true)
  const [received, setReceived] = useState(() => preview.kind === 'manual' && preview.amount !== null ? formatNumberInput(preview.amount, i18n.language) : '')
  const manual = preview.kind === 'manual'
  const needsAmount = manual && add && preview.differentCurrency
  const amount = needsAmount ? Number(parseAmountInput(received, i18n.language, preview.currency)) : undefined
  const invalid = needsAmount && !(amount && amount > 0)
  return (
    <Sheet visible testID="transfer-entry-sheet" closeLabel={t('transactions.close')} title={t('transactions.transfer.destinationTitle')} onClose={onClose}>
      <View style={{ gap: themeTokens.spacing[4] }}>
        {manual ? (
          <FormSwitchRow label={t('transactions.transfer.addIncoming')} value={add} onValueChange={setAdd} disabled={pending} />
        ) : (
          <Text tone="muted">{t(NOTES[preview.kind])}</Text>
        )}
        {needsAmount ? (
          <TextField
            label={`${t('transactions.transfer.received')} (${preview.currency})`}
            hint={preview.amount === null ? t('transactions.transfer.noRate') : null}
            keyboardType="decimal-pad"
            value={received}
            editable={!pending}
            onChangeText={setReceived}
          />
        ) : null}
        {refusal ? <FormNotice tone="destructive">{refusal}</FormNotice> : null}
        <Button
          block
          label={t('transactions.transfer.continue')}
          disabled={invalid || pending}
          onPress={() => {
            if (invalid || pending) return
            onSubmit(manual && add ? { ...draft, incoming: amount === undefined ? {} : { amount } } : draft)
          }}
        />
      </View>
    </Sheet>
  )
}
