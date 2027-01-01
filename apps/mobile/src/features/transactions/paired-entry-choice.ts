import type { TFunction } from 'i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import type { PairedEntryQuestion } from '@/lib/api/paired-entry-question'

export type PairedChoice = 'delete' | 'keep'

/** What the request carries the second time; `pairedEntryQuestion` names the question it answers. */
export type PairedEntryReply = Readonly<{ pairedEntry: PairedChoice | 'update'; pairedEntryAmount?: number; pairedEntryQuestion?: string }>

/** The person closed the question without answering: nothing was written, and nothing went wrong. */
export class PairedEntryUndecided extends ApiError {
  constructor() { super('cancelled') }
}

const isAsked = (error: unknown): error is ApiError => error instanceof ApiError && error.serverCode === 'transfer_decision_required'

/** `amount` names the payment when the question is about a single one. */
const askOnUndo = (t: TFunction, amount?: string) => new Promise<PairedChoice>((resolve, reject) => {
  Alert.alert(t('transactions.transfer.pairTitle'), amount ? t('transactions.transfer.pairDescriptionOne', { amount }) : t('transactions.transfer.pairDescription'), [
    { text: t('common.cancel'), style: 'cancel', onPress: () => reject(new PairedEntryUndecided()) },
    { text: t('transactions.transfer.keep'), onPress: () => resolve('keep') },
    { text: t('transactions.transfer.remove'), style: 'destructive', onPress: () => resolve('delete') },
  ])
})

/** Retry only a refused (rolled back) write, after an explicit choice about the added entry. */
export async function withPairedEntryChoice<T>(t: TFunction, save: (choice?: PairedChoice) => Promise<T>, amount?: string): Promise<T> {
  try {
    return await save()
  } catch (error) {
    if (!isAsked(error)) throw error
    return save(await askOnUndo(t, amount))
  }
}

/** The same for a new amount: asked again when the payment or the entry changed while the person was deciding. */
export async function withPairedEntryReply<T>(t: TFunction, ask: (question: PairedEntryQuestion) => Promise<PairedEntryReply>, save: (reply?: PairedEntryReply) => Promise<T>): Promise<T> {
  let reply: PairedEntryReply | undefined
  for (;;) {
    try {
      return await save(reply)
    } catch (error) {
      if (!isAsked(error)) throw error
      reply = error.pairedEntryQuestion ? await ask(error.pairedEntryQuestion) : { pairedEntry: await askOnUndo(t) }
    }
  }
}
