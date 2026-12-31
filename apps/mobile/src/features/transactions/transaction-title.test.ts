import { initMobileI18n } from '@/lib/i18n'

import { transactionFixture } from './test-fixtures'
import { recentTransactionTitle, transactionTitle } from './transaction-title'
import type { TransactionDto } from './transactions-contract'
import { mapTransactions } from './transactions-view-model'

const title = async (fields: Partial<TransactionDto>, language = 'en') => {
  const { t } = await initMobileI18n(language)
  return transactionTitle(mapTransactions({ transactions: [{ ...transactionFixture, transactionMerchantKey: null, description: null, descriptionDirty: null, ...fields }] })[0]!, t)
}
const TRANSFER_IN = { transactionTypeKey: { name: 'TRANSFER_IN' } }
const TRANSFER_OUT = { transactionTypeKey: { name: 'TRANSFER_OUT' } }

describe('transactionTitle', () => {
  it.each([
    ['en', 'Incoming transfer', 'Outgoing transfer', 'Transfer to Savings pot'],
    ['es', 'Transferencia recibida', 'Transferencia enviada', 'Transferencia a Savings pot'],
    ['pt-PT', 'Transferência recebida', 'Transferência enviada', 'Transferência para Savings pot'],
    ['it', 'Trasferimento in entrata', 'Trasferimento in uscita', 'Trasferimento a Savings pot'],
    ['fr', 'Virement reçu', 'Virement émis', 'Virement vers Savings pot'],
    ['de', 'Eingehende Umbuchung', 'Ausgehende Umbuchung', 'Umbuchung zu Savings pot'],
  ])('says what a transfer without text is in %s', async (language, incoming, outgoing, to) => {
    expect(await title(TRANSFER_IN, language)).toBe(incoming)
    expect(await title(TRANSFER_OUT, language)).toBe(outgoing)
    expect(await title({ ...TRANSFER_OUT, transferDestination: { type: 'account', key: 8, name: 'Savings pot' } }, language)).toBe(to)
  })

  it('names no account when the API sends none, as for a member who cannot see it', async () => {
    expect(await title({ ...TRANSFER_OUT, transferDestination: null })).toBe('Outgoing transfer')
  })

  it('names a destination with no name of its own as an unnamed account', async () => {
    expect(await title({ ...TRANSFER_OUT, transferDestination: { type: 'account', key: 8, name: '' } })).toBe('Transfer to Unnamed account')
  })

  it('always prefers the merchant, then the description', async () => {
    const destination = { ...TRANSFER_OUT, transferDestination: { type: 'account' as const, key: 8, name: 'Savings pot' } }
    expect(await title({ ...destination, description: 'July savings', transactionMerchantKey: { name: 'My bank' } })).toBe('My bank')
    expect(await title({ ...destination, description: 'July savings' })).toBe('July savings')
    expect(await title({ ...TRANSFER_IN, description: 'From Ana', transactionMerchantKey: { name: ' ' } })).toBe('From Ana')
  })

  it('gives no title to another row without text', async () => {
    expect(await title({ transactionTypeKey: { name: 'PAYMENT' } })).toBeNull()
  })
})

describe('recentTransactionTitle', () => {
  const row = { kind: 'persisted' as const, displayName: null, occurredAt: null, amount: 42, currencyCode: 'EUR' }

  it('says which way a transfer without a name went, and leaves other rows unnamed', async () => {
    const { t } = await initMobileI18n('en')
    expect(recentTransactionTitle({ ...row, direction: 'credit', transfer: true }, t)).toBe('Incoming transfer')
    expect(recentTransactionTitle({ ...row, direction: 'debit', transfer: true }, t)).toBe('Outgoing transfer')
    expect(recentTransactionTitle({ ...row, displayName: 'Rent', direction: 'debit', transfer: true }, t)).toBe('Rent')
    expect(recentTransactionTitle({ ...row, direction: 'credit' }, t)).toBe('Unnamed transaction')
  })
})
