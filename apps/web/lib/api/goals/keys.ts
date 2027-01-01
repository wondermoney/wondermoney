export const goalsQueryKey = ["goals"] as const;

export const availableToAssignQueryKey = ["goals", "available-to-assign"] as const;

/** Under `availableToAssignQueryKey`, which every change to a goal's money invalidates. */
export const availableToAssignInQueryKey = (currency: string) =>
  [...availableToAssignQueryKey, currency] as const;

/** Under `goalsQueryKey`, which every payment from a goal and every undone one invalidates. */
export const goalLeftToPayQueryKey = (transactionKey: number) =>
  ["goals", "left-to-pay", transactionKey] as const;

export const debtStrategyQueryKey = ["goals", "debt-strategy"] as const;

export const goalDetailsRootKey = ["goal"] as const;

export const goalQueryKey = (goalKey: number) =>
  [...goalDetailsRootKey, goalKey] as const;

export const goalActivityListQueryKey = (goalKey: number) =>
  ["goal-activity", goalKey] as const;

/** The activity's pages; under `goalActivityListQueryKey`, which every goal mutation invalidates. */
export const goalActivityQueryKey = (goalKey: number) =>
  [...goalActivityListQueryKey(goalKey), "pages"] as const;
