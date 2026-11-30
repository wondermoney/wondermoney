/**
 * The activation nudge switch (`services/email/activation-nudge.service.ts`).
 *
 * `ACTIVATION_EMAILS_ENABLED=true` (or `1`, `on`, `yes`) on the worker that runs the scheduler
 * registers the daily `activation-nudge.sweep`, which emails one reminder to an account that has not
 * added a financial account two days after signing up. Anything else, unset included, leaves it
 * off: the schedule is removed and nothing is sent. Off by default, so a self-hosted server never
 * emails its people a reminder its operator did not choose; the hosted instance turns it on.
 */
export function isActivationEmailsEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const value = env['ACTIVATION_EMAILS_ENABLED']?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on' || value === 'yes';
}
