// The wizard may end in onboarding. Carry the confirmation to the next view of this budget
// in the same tab, without an address parameter that could be shared or replayed.
export function rememberFirstBudget(userId: string, budgetKey: number) {
  try {
    sessionStorage.setItem(`wm:first-budget:${userId}`, String(budgetKey));
  } catch {
    // Storage is optional. A saved budget must still open.
  }
}

export function pendingFirstBudget(userId: string): number | null {
  try {
    const saved = sessionStorage.getItem(`wm:first-budget:${userId}`);
    return saved ? Number(saved) : null;
  } catch {
    return null;
  }
}

export function forgetFirstBudget(userId: string) {
  try {
    sessionStorage.removeItem(`wm:first-budget:${userId}`);
  } catch {
    // The browser may have disabled storage since the read.
  }
}
