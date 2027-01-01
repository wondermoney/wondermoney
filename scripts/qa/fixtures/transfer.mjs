// What the flows look for: the payment's merchant, and the added entry's amount before and after a correction.
export const transfer = { amount: 200, destination: 'Savings', merchant: 'Monthly savings', received: 195 }

const path = (transactionKey) => '/v1/account/transaction/' + transactionKey

/**
 * A transfer whose incoming side was added with it and then corrected by hand, as when a fee was taken.
 * Made through the API as its own member, so the entry, its link and the balances are the app's. From
 * then on the entry can't follow the payment by itself, and a new amount asks what to do with it.
 */
export async function makeTransfer(account, { read, write }) {
  // Each list also holds the account's opening balance.
  const only = async (accountKey, amount) => {
    const { transactions } = await read('/v1/account/' + accountKey + '/transaction')
    const found = transactions.filter((row) => row.settlementAmount === amount)
    if (transactions.length !== 2 || found.length !== 1)
      throw Error('Expected one transaction of ' + amount + ' on account ' + accountKey)
    return found[0]
  }
  const { amount, destination, merchant, received } = transfer
  const { currencies } = await read('/v1/account/currencies')
  const currencyId = currencies.find(({ code }) => code === 'EUR').currencyKey
  const { transactionTypes } = await read('/v1/account/transaction-types')
  await write('POST', '/v1/account/' + account.accountKey + '/transaction', {
    settlementAmount: amount,
    settlementCurrencyId: currencyId,
    transactionDate: new Date().toISOString(),
    transactionMerchantName: merchant,
    transactionTypeId: transactionTypes.find(({ name }) => name === 'PAYMENT').transactionTypeKey,
  })
  const payment = await only(account.accountKey, -amount)
  const { accountKey } = await (
    await write('POST', '/v1/account/offline', {
      currencyId,
      currentBalance: 500,
      name: destination,
      returnAccountKey: true,
    })
  ).json()
  await write('PATCH', path(payment.transactionKey), {
    transactionType: 'TRANSFER_OUT',
    transferDestination: { key: accountKey, type: 'account' },
    transferIncoming: {},
  })
  const entry = await only(accountKey, amount)
  await write('PATCH', path(entry.transactionKey), { updatedAmount: received })
  await only(accountKey, received)
  await only(account.accountKey, -amount)
}
