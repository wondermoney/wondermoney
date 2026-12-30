export const availableToAssignKey = (epochId: number) => ['goals', 'available-to-assign', epochId] as const
export const goalsKey = (epochId: number) => ['goals', epochId] as const
export const archivedGoalsKey = (epochId: number) => ['goals', 'archived', epochId] as const
export const goalDetailKey = (epochId: number, goalId: number) => ['goal', epochId, goalId] as const
export const goalActivityKey = (epochId: number, goalId: number) => ['goal-activity', epochId, goalId] as const
export const goalCreateUnknownKey = (epochId: number) => ['goal-create-unknown', epochId] as const
export const debtStrategyKey = (epochId: number) => ['goals', 'debt-strategy', epochId] as const

/** The goals and their progress, which follow the balances of the accounts linked to them. */
export const isGoalProgressQueryForEpoch = (queryKey: readonly unknown[], epochId: number): boolean => (
  (queryKey[0] === 'goals' && (queryKey[1] === epochId || (queryKey[1] === 'archived' && queryKey[2] === epochId)))
  || ((queryKey[0] === 'goal' || queryKey[0] === 'goal-activity') && queryKey[1] === epochId)
)
