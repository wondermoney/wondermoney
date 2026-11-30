/**
 * The monthly story's AI narrative switch (`services/budget/monthly-story-narrative.service.ts`).
 *
 * `MONTHLY_STORY_AI_ENABLED=true` (or `1`, `on`, `yes`) lets the monthly story email send its
 * factual sentences to the configured AI provider to be rephrased. Anything else, unset included,
 * keeps them as the template's plain sentences and sends nothing to a model. Off by default, so a
 * self-hosted server with a model set up for the other features does not send every person's
 * monthly figures to it unless its operator chose that. Read by the worker.
 */
export function isMonthlyStoryAiEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const value = env['MONTHLY_STORY_AI_ENABLED']?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on' || value === 'yes';
}
