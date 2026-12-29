import { z } from 'zod';

/**
 * One home section in the stored `dashboardLayout`: its id and whether the
 * person hid it. Ids are validated as strings rather than against this
 * release's section list, so a layout written by a newer client survives an
 * older server; `mergeDashboardLayout` in `@wondermoney/shared/dashboard-layout`
 * drops ids it cannot render and appends sections the saved layout predates.
 */
export const dashboardLayoutEntrySchema = z.object({
  hidden: z.boolean(),
  id: z.string().trim().min(1).max(64),
});

/**
 * The stored layout is a list, not a map, because order is the point. Duplicate
 * ids are deduplicated deterministically (the first entry wins) instead of
 * rejected: a client that sends the same section twice still gets a usable
 * document, and the stored order stays the one the person saw.
 */
export const dashboardLayoutSchema = z
  .array(dashboardLayoutEntrySchema)
  .max(64)
  .transform((entries) => {
    const seen = new Set<string>();
    return entries.filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    });
  });

const MAX_ONBOARDING_GOALS = 2;

/** A goal id: lower-case letters, digits and underscores (`credit_card`). */
const onboardingGoalIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/);

/**
 * What the person said they want to improve first, in onboarding, as a client sends it: at most
 * two goal ids, in the order they were chosen. Ids rather than this release's goal list
 * (`@wondermoney/shared/onboarding-goals`), so a goal a newer client stores survives an older
 * server; each client shows the ids it knows. A goal sent twice is stored once.
 */
export const onboardingGoalsSchema = z
  .array(onboardingGoalIdSchema)
  .max(MAX_ONBOARDING_GOALS)
  .transform((goals) => [...new Set(goals)]);

/**
 * The stored goals as they are read back: lenient, so a damaged value (a hand-edited row) never
 * fails the whole preferences document. It keeps the first two valid ids, each once, and reads
 * anything that is not a list as no goals.
 */
const storedOnboardingGoalsSchema = z.unknown().optional().transform((value): string[] => {
  if (!Array.isArray(value)) return [];
  const goals: string[] = [];
  for (const item of value) {
    const goal = onboardingGoalIdSchema.safeParse(item);
    if (goal.success && !goals.includes(goal.data)) goals.push(goal.data);
    if (goals.length === MAX_ONBOARDING_GOALS) break;
  }
  return goals;
});

/**
 * The per-user preferences document stored on `appuser.preferences`.
 *
 * A JSON document rather than one column per setting: a new preference is a
 * schema change here, not a migration. It is validated on every read and write,
 * so a value written by an older release (or a hand-edited row) can never reach
 * a caller with the wrong type, and unknown keys are dropped on write.
 *
 * `previewFeatures` gates features that are shipped but not ready for everyone;
 * see `middleware/preview-features.ts`. `dashboardLayout` is the home sections'
 * order and visibility, shared by web and mobile. An empty layout means the
 * default order, so sections added later reach everyone without a migration.
 * `aiHidden` turns every AI feature off for this person, whatever the instance
 * has configured; see `services/ai/ai-availability.ts`. `onboardingGoals` is what
 * the person chose to improve first; empty until they answer.
 */
export const userPreferencesSchema = z.object({
  aiHidden: z.boolean().default(false),
  dashboardLayout: dashboardLayoutSchema.default([]),
  mcpDiscoveryDismissed: z.literal(true).optional(),
  onboardingGoals: storedOnboardingGoalsSchema,
  previewFeatures: z.boolean().default(false),
});

export type UserPreferences = z.infer<typeof userPreferencesSchema>;

/**
 * `PATCH /v1/user/me/preferences` takes a partial document. Unknown keys are
 * stripped by the object schema (so a newer client can send a key this server
 * does not know yet without breaking the request), and a patch that leaves no
 * known key is refused rather than silently doing nothing.
 */
export const patchUserPreferencesSchema = z.object({
  body: z
    .object({
      aiHidden: z.boolean().optional(),
      dashboardLayout: dashboardLayoutSchema.optional(),
      mcpDiscoveryDismissed: z.literal(true).optional(),
      onboardingGoals: onboardingGoalsSchema.optional(),
      previewFeatures: z.boolean().optional(),
    })
    .refine((value) => Object.keys(value).length > 0, 'At least one preference is required'),
});
