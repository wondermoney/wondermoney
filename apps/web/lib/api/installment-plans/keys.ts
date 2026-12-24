/**
 * Every installment-plan query lives under one root, so a plan mutation can refresh the lists,
 * the detail, the commitments and the suggestions with one prefix.
 */
export const installmentPlansRootKey = ["installment-plans"] as const;

export const installmentPlanKeys = {
  list: (accountId?: number) =>
    [...installmentPlansRootKey, "list", accountId ?? "all"] as const,
  detail: (planId: number | string) =>
    [...installmentPlansRootKey, "detail", String(planId)] as const,
  commitments: (accountId?: number) =>
    [...installmentPlansRootKey, "commitments", accountId ?? "all"] as const,
  suggestions: (accountId?: number) =>
    [...installmentPlansRootKey, "suggestions", accountId ?? "all"] as const,
};
