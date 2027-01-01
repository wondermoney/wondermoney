import { scrubLogArgument } from '@utils/database-error';

const LEVELS = ['debug', 'error', 'info', 'log', 'warn'] as const;

/**
 * Makes `console` write a database error without the row it quotes. Libraries log there (Better Auth
 * and its router, for one), and Sentry sends what they log as an event, a log and a breadcrumb. Call
 * it after `Sentry.init`, so that Sentry's own console hooks get the scrubbed arguments too. Returns
 * a function that undoes it.
 */
export function scrubConsole(): () => void {
  const original = { ...console };
  for (const level of LEVELS) {
    console[level] = (...args: unknown[]) => { original[level](...args.map(scrubLogArgument)); };
  }
  return () => { Object.assign(console, original); };
}
