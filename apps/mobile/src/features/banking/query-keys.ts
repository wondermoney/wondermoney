const bankingRootKey = (epochId: number) => ['banking', epochId] as const

export const bankConnectionsKey = (epochId: number) =>
  [...bankingRootKey(epochId), 'connections'] as const

export const bankInstitutionsKey = (epochId: number, countryCode?: string) =>
  [...bankingRootKey(epochId), 'institutions', countryCode ?? 'auto'] as const

export const bankAlertsKey = (epochId: number) =>
  [...bankingRootKey(epochId), 'alerts'] as const

/** Keyed by provider too: a SimpleFIN connection id and an Enable Banking one can be equal. */
export const bankSyncHistoryKey = (epochId: number, connectionId: number, provider: string = 'EnableBanking') =>
  [...bankingRootKey(epochId), 'sync-history', provider, connectionId] as const

export const enableBankingCredentialKey = (epochId: number) =>
  [...bankingRootKey(epochId), 'enable-banking-credential'] as const

/** Accounts the person's bank links found already in the household, waiting for their choice. */
export const existingAccountOffersKey = (epochId: number) =>
  [...bankingRootKey(epochId), 'existing-account-offers'] as const

/** Cards the person's Reconnects could not match for sure, waiting for their answer. */
export const reconnectCardQuestionsKey = (epochId: number) =>
  [...bankingRootKey(epochId), 'reconnect-card-questions'] as const
