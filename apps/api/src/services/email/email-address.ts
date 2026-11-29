/**
 * A `Name <address>` mailbox for a From, To or Reply-To header, safe for any display name.
 *
 * The name can come from a public form (the landing site's contact form) or an account's first
 * name, so it is never trusted to be a plain word. Written unquoted, a name such as
 * `Support <attacker@example.test>, x` reads as two mailboxes, and a CR/LF could start a new header.
 * The name is therefore always a quoted string (RFC 5322 3.2.4): control characters, CR and LF
 * become spaces, `"` and `\` are escaped. Both Resend and nodemailer take it as one mailbox. The
 * address itself is never rewritten: callers pass a validated one.
 */
export function formatAddress(email: string, name?: null | string): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const display = name?.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!display) return email;
  return `"${display.replace(/["\\]/gu, (character) => `\\${character}`)}" <${email}>`;
}
