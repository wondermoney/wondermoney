/** Home's insights, one entry per month (`current` for the server's current month). */
export const insightsRootKey = (epochId: number) => ['insights', epochId] as const
export const insightsKey = (epochId: number, month?: string) => [...insightsRootKey(epochId), month ?? 'current'] as const

export const isInsightsQueryForEpoch = (queryKey: readonly unknown[], epochId: number): boolean => (
  queryKey[0] === 'insights' && queryKey[1] === epochId
)
