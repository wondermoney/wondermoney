/**
 * Which accounts are the team's own or a test's, so product analytics can leave them out. Events
 * carry an account's random id and never its address, so the analytics project cannot tell by
 * itself: the outbox worker reads the address here and sends only the answer (`internal`).
 *
 * It decides nothing else. Anyone can sign up with a test address, so an internal account must
 * never get access, limits or features from it.
 */

/**
 * A test account's address: `test-<uuid>@wonder.money`, which every new one uses
 * (`.claude/skills/test-accounts/SKILL.md`), or `test+<something>@<any domain>`, for a self-hosted
 * server's own tests and older accounts.
 */
export const TEST_ACCOUNT_EMAIL_PATTERN =
  /^(?:test-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}@wonder\.money|test\+[a-z0-9][a-z0-9-]*@[^\s@]+)$/u;

const ENTRY_PATTERN = /^[^\s@]*@[^\s@]+$/u;

/**
 * `ANALYTICS_INTERNAL_EMAILS`: the team's addresses, separated by commas. An entry is an address
 * (`ana@example.com`, which also covers `ana+anything@example.com`) or a whole domain
 * (`@example.com`, without its subdomains).
 */
export function internalEmailEntries(value: string | undefined): string[] {
  return (value ?? '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
}

export function isInternalAccountEmail(emailAddress: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const email = emailAddress.trim().toLowerCase();
  if (TEST_ACCOUNT_EMAIL_PATTERN.test(email)) return true;

  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  const domain = email.slice(at);
  const withoutTag = `${email.slice(0, at).split('+', 1)[0]}${domain}`;
  return internalEmailEntries(env['ANALYTICS_INTERNAL_EMAILS'])
    .some((entry) => entry === domain || entry === email || entry === withoutTag);
}

/** Whether every entry is an address or an `@domain`: a bare `example.com` would match nobody. */
export function isInternalEmailList(value: string): boolean {
  return internalEmailEntries(value).every((entry) => ENTRY_PATTERN.test(entry));
}
