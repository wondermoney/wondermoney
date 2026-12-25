/** Home's insights, one entry per month under it (`current` for the server's current month). */
export const insightsRootKey = ["insights"] as const;

export const insightsKey = (month?: string) =>
  [...insightsRootKey, month ?? "current"] as const;
