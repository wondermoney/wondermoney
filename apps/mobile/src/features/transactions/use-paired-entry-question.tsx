import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'

import type { PairedEntryQuestion } from '@/lib/api/paired-entry-question'
import { useFormatMoney } from '@/lib/formatters/money-display'

import { PairedEntryUndecided, type PairedEntryReply } from './paired-entry-choice'
import { PairedEntryQuestionSheet } from './paired-entry-question-sheet'

const STAYS = { account_closed: 'closed', account_connected: 'connected', linked: 'linked', read_only: 'readOnly' } as const

/** The question's words, under `transactions.transfer`. */
function wordsOf({ answers, reason }: PairedEntryQuestion) {
  if (reason === 'transfer_ends' && answers.includes('delete')) return { title: 'pairTitle', description: 'changed.ends' } as const
  if (reason === 'transfer_ends') return { title: 'changed.staysTitle', description: 'changed.endsKept' } as const
  if (answers.includes('update')) return { title: 'changed.updateTitle', description: reason === 'currency' ? 'changed.received' : 'changed.differs' } as const
  return { title: 'changed.staysTitle', description: reason in STAYS ? `changed.${STAYS[reason as keyof typeof STAYS]}` : 'changed.stays' } as const
}

type Asked = Readonly<{ description: string; question: PairedEntryQuestion; resolve: (reply: PairedEntryReply) => void; reject: (reason: PairedEntryUndecided) => void }>

/**
 * Asks what becomes of the entry added with a transfer when the payment's new amount can't be carried
 * over to it. `sheet` is for another currency, where the answer needs the amount that arrived.
 */
export function usePairedEntryQuestion() {
  const { t, i18n } = useTranslation()
  const formatMoney = useFormatMoney()
  const [asked, setAsked] = useState<Asked | null>(null)

  const ask = (question: PairedEntryQuestion) => new Promise<PairedEntryReply>((resolve, reject) => {
    const { answers, reason } = question
    const money = (amount: number, currency: string) => formatMoney(amount, { locale: i18n.resolvedLanguage ?? i18n.language, currency })
    const words = wordsOf(question)
    const description = t(`transactions.transfer.${words.description}`, {
      entry: money(question.entryAmount, question.entryCurrency),
      payment: money(question.paymentAmount, question.paymentCurrency),
    })
    if (reason === 'currency' && answers.includes('update')) {
      setAsked({ description, question, resolve, reject })
      return
    }
    const answer = (pairedEntry: PairedEntryReply['pairedEntry']) => () => resolve({ pairedEntry, pairedEntryQuestion: question.question })
    Alert.alert(t(`transactions.transfer.${words.title}`), description, [
      { text: t('common.cancel'), style: 'cancel', onPress: () => reject(new PairedEntryUndecided()) },
      // The only answer: the edit is saved and the entry stays, or nothing happens.
      ...(answers.includes('keep') ? [{ text: answers.length === 1 ? t('common.save') : t('transactions.transfer.keep'), onPress: answer('keep') }] : []),
      ...(answers.includes('update') ? [{ text: t('transactions.transfer.changed.update'), onPress: answer('update') }] : []),
      ...(answers.includes('delete') ? [{ text: t('transactions.transfer.remove'), style: 'destructive' as const, onPress: answer('delete') }] : []),
    ])
  })

  const sheet = asked ? (
    <PairedEntryQuestionSheet
      key={asked.question.question}
      description={asked.description}
      question={asked.question}
      onAnswer={(reply) => { setAsked(null); asked.resolve(reply) }}
      onClose={() => { setAsked(null); asked.reject(new PairedEntryUndecided()) }}
    />
  ) : null
  return { ask, sheet }
}
