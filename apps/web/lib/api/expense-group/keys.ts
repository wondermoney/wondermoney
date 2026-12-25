/** Every settlement suggestion list, whichever group it is for. */
export const settlementSuggestionsRootKey = [
  "expense-group-settlement-suggestions",
] as const;

/** The domain's query keys: the list, and everything of one group under its own prefix. */
export const expenseGroupKeys = {
  all: ["expense-groups"] as const,
  list: () => ["expense-groups", "list"] as const,
  group: (groupId: number) => ["expense-groups", "detail", groupId] as const,
  balances: (groupId: number) =>
    ["expense-groups", "detail", groupId, "balances"] as const,
  expenses: (groupId: number) =>
    ["expense-groups", "detail", groupId, "shares"] as const,
  expense: (groupId: number, transactionId: number) =>
    ["expense-groups", "detail", groupId, "shares", transactionId] as const,
  settlements: (groupId: number) =>
    ["expense-groups", "detail", groupId, "settlements"] as const,
  suggestions: (groupId: number, params: object) =>
    [...settlementSuggestionsRootKey, groupId, params] as const,
};
