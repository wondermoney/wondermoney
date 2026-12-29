import { afterAccountCreated, createdAccountKey } from './after-account-created'

describe('createdAccountKey', () => {
  it('finds the one account the list did not have before', () => {
    expect(createdAccountKey([{ accountKey: 3 }, { accountKey: 7 }], [{ accountKey: 3 }, { accountKey: 9 }, { accountKey: 7 }])).toBe(9)
    // A list not read before counts as empty.
    expect(createdAccountKey(undefined, [{ accountKey: 6 }])).toBe(6)
  })

  it('finds none rather than guess', () => {
    expect(createdAccountKey([{ accountKey: 1 }], [{ accountKey: 1 }, { accountKey: 4 }, { accountKey: 2 }])).toBeNull()
    expect(createdAccountKey(undefined, [{ accountKey: 5 }, { accountKey: 6 }])).toBeNull()
    expect(createdAccountKey([{ accountKey: 1 }], [{ accountKey: 1 }])).toBeNull()
    expect(createdAccountKey([{ accountKey: 1 }], undefined)).toBeNull()
  })
})

describe('afterAccountCreated', () => {
  it('opens the new account, where its first transactions go in', () => {
    expect(afterAccountCreated(undefined, '/accounts', 42)).toEqual({ pathname: '/accounts/[accountId]', params: { accountId: '42' } })
  })

  it('opens card settings only on the newly identified account', () => {
    expect(afterAccountCreated('card', '/accounts', 42)).toEqual({ pathname: '/accounts/[accountId]/edit', params: { accountId: '42' } })
    expect(afterAccountCreated('card', '/accounts', null)).toBe('/accounts')
  })

  it('opens the import on the new account when the person came to import a statement', () => {
    expect(afterAccountCreated('import', '/accounts', 42)).toEqual({ pathname: '/accounts/transactions/import', params: { accountId: '42' } })
    expect(afterAccountCreated(['import'], '/', null)).toBe('/accounts/transactions/import')
  })

  it('goes where it would have without the account when it is not known', () => {
    expect(afterAccountCreated(undefined, '/accounts')).toBe('/accounts')
    expect(afterAccountCreated(undefined, '/', null)).toBe('/')
  })
})
