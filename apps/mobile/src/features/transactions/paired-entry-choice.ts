import type { TFunction } from 'i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'

export type PairedChoice = 'delete' | 'keep'

/** The person closed the question without answering: nothing was written, and nothing went wrong. */
export class PairedEntryUndecided extends ApiError {
  constructor() { super('cancelled') }
}

/** Retry only a refused (rolled back) write, after an explicit choice about the added entry. */
export async function withPairedEntryChoice<T>(t: TFunction, save: (choice?: PairedChoice) => Promise<T>): Promise<T> {
  try {
    return await save()
  } catch (error) {
    if (!(error instanceof ApiError) || error.serverCode !== 'transfer_decision_required') throw error
    const choice = await new Promise<PairedChoice>((resolve, reject) => {
      Alert.alert(t('transactions.transfer.pairTitle'), t('transactions.transfer.pairDescription'), [
        { text: t('common.cancel'), style: 'cancel', onPress: () => reject(new PairedEntryUndecided()) },
        { text: t('transactions.transfer.keep'), onPress: () => resolve('keep') },
        { text: t('transactions.transfer.remove'), style: 'destructive', onPress: () => resolve('delete') },
      ])
    })
    return save(choice)
  }
}
